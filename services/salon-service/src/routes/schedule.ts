import { Router } from 'express';
import { z } from 'zod';
import { isoDate } from '../validators';
import { pool } from '../db';
import { authenticate, requirePermission, requireRole, HttpError } from '../middleware';
import { assertScheduleCompatible, readScheduleState, scheduleChanges, writeScheduleAudit } from '../schedule-integrity';

const router = Router();
router.use(authenticate);

const querySchema = z.object({
  from: isoDate(),
  to: isoDate(),
  city: z.enum(['Москва', 'Каспийск']).optional(),
});

// ===== Ассистенты: кто к какому врачу прикреплён в конкретный день =====
// Объявлено до '/:masterId', иначе '/assistants' уедет в него как id мастера.

router.get('/assistants/all', async (req, res, next) => {
  try {
    const q = querySchema.parse(req.query);
    const { rows } = await pool.query(
      `SELECT work_date::text AS work_date, assistant_id, master_id, city
         FROM salons.assistant_assignments
        WHERE company_id = $1 AND work_date >= $2::date AND work_date <= $3::date
          AND ($4::text IS NULL OR city = $4::text)
        ORDER BY work_date`,
      [req.auth!.company_id, q.from, q.to, q.city ?? null],
    );
    return res.json({ items: rows });
  } catch (e) { return next(e); }
});

// Пару задают с любой стороны: выделили дни ассистента — выбирают врача,
// выделили дни врача — выбирают, кто ему в этот день ассистирует.
// null на одной из сторон снимает прикрепление: assistant_id без master_id —
// «этот ассистент сегодня никому», master_id без assistant_id — «у этого врача
// сегодня никого». Отдельный DELETE на каждую дату означал бы пачку запросов
// при снятии выделенного диапазона.
const assignSchema = z.object({
  items: z.array(z.object({
    work_date: isoDate(),
    city: z.enum(['Москва', 'Каспийск']).nullish(),
    assistant_id: z.string().uuid().nullable().optional(),
    master_id: z.string().uuid().nullable().optional(),
  }).refine((d) => d.assistant_id || d.master_id, {
    message: 'assistant_id or master_id required',
  })).min(1).max(366),
});

router.put('/assistants/all', requireRole(['owner', 'admin']), requirePermission('schedule.edit'), async (req, res, next) => {
  const client = await pool.connect();
  try {
    const { items } = assignSchema.parse(req.body);
    const companyId = req.auth!.company_id;
    await client.query('BEGIN');
    // Общий lock компании берём ДО любых строк: связанные legacy-смены могут
    // иметь NULL в прикреплении, а блокировка только своего сотрудника не защищает соседа.
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1::text, 76328))', [req.auth!.company_id]);

    // Оба сотрудника должны принадлежать компании: id приходят с клиента, и
    // без проверки чужого мастера можно было бы прикрепить к своему графику.
    const ids = [...new Set(items.flatMap((it) => [it.assistant_id, it.master_id].filter(Boolean)))];
    // Пустой день ещё не имеет строки расписания: блокируем сотрудников,
    // иначе два города прошли бы проверку одновременно. Общий порядок исключает дедлоки.
    const own = await client.query(
      `SELECT id FROM salons.masters WHERE company_id = $1 AND id = ANY($2::uuid[]) ORDER BY id FOR UPDATE`,
      [companyId, ids],
    );
    if (own.rows.length !== ids.length) throw new HttpError(404, 'master not found');

    const keys = items.flatMap(it => it.assistant_id && it.master_id
      ? [{ master_id: it.assistant_id, date: it.work_date }] : []);
    const before = await readScheduleState(client, companyId, keys);

    for (const it of items) {
      if (!it.master_id) {
        await client.query(
          `DELETE FROM salons.assistant_assignments
            WHERE company_id = $1 AND assistant_id = $2 AND work_date = $3::date
              AND ($4::text IS NULL OR city = $4::text)`,
          [companyId, it.assistant_id, it.work_date, it.city ?? null],
        );
        continue;
      }
      // Снятие со стороны врача: у него в этот день может быть не один
      // ассистент, поэтому убираем всех — выбор «никого» так и читается.
      if (!it.assistant_id) {
        await client.query(
          `DELETE FROM salons.assistant_assignments
            WHERE company_id = $1 AND master_id = $2 AND work_date = $3::date
              AND ($4::text IS NULL OR city = $4::text)`,
          [companyId, it.master_id, it.work_date, it.city ?? null],
        );
        continue;
      }
      if (it.master_id === it.assistant_id) throw new HttpError(400, 'assistant cannot assist self');
      const schedules = await client.query(
        `SELECT master_id, city FROM salons.master_schedules
          WHERE company_id = $1 AND work_date = $2::date AND master_id = ANY($3::uuid[])`,
        [companyId, it.work_date, [it.master_id, it.assistant_id]],
      );
      const doctorCity = schedules.rows.find(row => row.master_id === it.master_id)?.city;
      const assistantCity = schedules.rows.find(row => row.master_id === it.assistant_id)?.city;
      const city = it.city ?? doctorCity ?? assistantCity ?? null;
      if ((doctorCity && city !== doctorCity) || (assistantCity && city !== assistantCity)) {
        throw new HttpError(409, 'Врач и ассистент должны работать в одном городе', 'SCHEDULE_CITY_CONFLICT');
      }
      const assignment = await client.query(
        `INSERT INTO salons.assistant_assignments AS aa (company_id, assistant_id, master_id, work_date, city)
         VALUES ($1, $2, $3, $4::date, $5::text)
         ON CONFLICT (assistant_id, work_date) DO UPDATE SET master_id = EXCLUDED.master_id, city = EXCLUDED.city
           WHERE aa.company_id = EXCLUDED.company_id`,
        [companyId, it.assistant_id, it.master_id, it.work_date, city],
      );
      if (!assignment.rowCount) throw scheduleKeyConflict();

      // Прикрепление к врачу и есть выход ассистента на работу: держать смену
      // отдельной галочкой значит делать ту же работу дважды и получать день,
      // за который прикрепление есть, а оплаты за выход нет — зарплата считает
      // ставку по рабочим дням графика.
      //
      // Часы берём у врача: ассистент выходит на его приём. Если у врача на
      // этот день смены нет — по шаблону компании, иначе 10:00–20:00.
      // Уже проставленную смену не перетираем: её могли задать руками короче
      // или длиннее. А вот выходной перебиваем — прикрепили, значит работает.
      const schedule = await client.query(
        `INSERT INTO salons.master_schedules AS ms
           (company_id, master_id, work_date, start_time, end_time, is_day_off, city)
         SELECT $1, $2, $4::date,
                COALESCE(doc.start_time, tmpl.start_time, TIME '10:00'),
                COALESCE(doc.end_time,   tmpl.end_time,   TIME '20:00'),
                FALSE, $5::text
           FROM (SELECT 1) AS one
           LEFT JOIN salons.master_schedules doc
             ON doc.company_id = $1 AND doc.master_id = $3 AND doc.work_date = $4::date AND doc.is_day_off = FALSE
           LEFT JOIN LATERAL (
             SELECT start_time, end_time
               FROM salons.schedule_templates
              WHERE company_id = $1 AND is_default = TRUE
              ORDER BY created_at
              LIMIT 1
           ) tmpl ON TRUE
         ON CONFLICT (master_id, work_date) DO UPDATE SET
           is_day_off = FALSE,
           city = COALESCE(EXCLUDED.city, ms.city),
           start_time = COALESCE(
             CASE WHEN ms.is_day_off THEN NULL ELSE ms.start_time END, EXCLUDED.start_time),
           end_time = COALESCE(
             CASE WHEN ms.is_day_off THEN NULL ELSE ms.end_time END, EXCLUDED.end_time)
           WHERE ms.company_id = EXCLUDED.company_id`,
        [companyId, it.assistant_id, it.master_id, it.work_date, city],
      );
      if (!schedule.rowCount) throw scheduleKeyConflict();
    }

    const changes = scheduleChanges(before, await readScheduleState(client, companyId, keys));
    await assertScheduleCompatible(client, companyId, changes);
    await writeScheduleAudit(client, companyId, req.auth!.sub, changes);
    await client.query('COMMIT');
    return res.json({ updated: items.length });
  } catch (e) {
    await client.query('ROLLBACK');
    return next(e);
  } finally {
    client.release();
  }
});

// До /:masterId: иначе слово services разобралось бы как UUID мастера.
router.get('/services', async (req, res, next) => {
  try {
    const q = z.object({ work_date: isoDate(), city: z.enum(['Москва', 'Каспийск']).optional() }).parse(req.query);
    const { rows } = await pool.query(
      `SELECT s.id, s.name, s.price, s.duration_minutes, s.color
         FROM salons.services s
        WHERE s.company_id = $1 AND s.is_active = TRUE
          AND EXISTS (
            SELECT 1 FROM salons.master_services ms
            JOIN salons.masters m ON m.id = ms.master_id
            JOIN salons.master_schedules d ON d.master_id = m.id AND d.company_id = m.company_id
            WHERE ms.service_id = s.id AND m.company_id = $1 AND m.is_active = TRUE
              AND d.work_date = $2::date AND d.is_day_off = FALSE
              AND ($3::text IS NULL OR d.city = $3::text)
          )
        ORDER BY s.name, s.id`,
      [req.auth!.company_id, q.work_date, q.city ?? null],
    );
    return res.json({ items: rows });
  } catch (e) { return next(e); }
});

// Часы профиля заданы ежедневно для всей компании, не шаблоном графика сотрудника.
// Отдельных исключений по датам/городам в текущей модели организации нет.
router.get('/organization-hours', async (req, res, next) => {
  try {
    const q = z.object({ date: isoDate(), city: z.enum(['Москва', 'Каспийск']) }).parse(req.query);
    const { rows } = await pool.query(
      `SELECT to_char(default_open, 'HH24:MI') AS start_time,
              to_char(default_close, 'HH24:MI') AS end_time
         FROM salons.company_profile WHERE company_id = $1`,
      [req.auth!.company_id],
    );
    const hours = rows[0];
    const status = !hours?.start_time || !hours?.end_time ? 'missing'
      : hours.start_time >= hours.end_time ? 'closed' : 'open';
    return res.json({ date: q.date, city: q.city, status, source: 'company_profile.daily',
      start_time: status === 'open' ? hours.start_time : null,
      end_time: status === 'open' ? hours.end_time : null });
  } catch (e) { return next(e); }
});

const historyQuerySchema = querySchema.pick({ from: true, to: true })
  .refine(q => q.from <= q.to, { path: ['to'], message: 'Дата окончания раньше даты начала' });

router.get('/:masterId/history', requirePermission('schedule.view'), async (req, res, next) => {
  try {
    const { masterId } = z.object({ masterId: z.string().uuid() }).parse(req.params);
    const { from, to } = historyQuerySchema.parse(req.query);
    const { rows } = await pool.query(`
      SELECT id, master_id, work_date::text AS date, actor_id, changed_at, before, after
        FROM salons.schedule_audit
       WHERE company_id = $1 AND master_id = $2 AND work_date BETWEEN $3::date AND $4::date
       ORDER BY changed_at DESC, id DESC`, [req.auth!.company_id, masterId, from, to]);
    return res.json({ items: rows });
  } catch (e) { return next(e); }
});

router.get('/:masterId', async (req, res, next) => {
  try {
    const q = querySchema.parse(req.query);
    const { rows } = await pool.query(
      `SELECT id, master_id, work_date::text AS work_date,
              start_time::text AS start_time, end_time::text AS end_time, is_day_off, city
       FROM salons.master_schedules
       WHERE company_id = $1 AND master_id = $2
         AND work_date >= $3::date AND work_date <= $4::date
         AND ($5::text IS NULL OR city = $5::text)
       ORDER BY work_date`,
      [req.auth!.company_id, req.params.masterId, q.from, q.to, q.city ?? null],
    );
    return res.json({ items: rows });
  } catch (e) { return next(e); }
});

// Снимок намеренно полный: null означает неизвестный город/часы, а не значения по умолчанию.
const snapshotTime = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/)
  .transform(value => value.length === 5 ? `${value}:00` : value);
const expectedScheduleSchema = z.object({
  is_day_off: z.boolean(),
  start_time: snapshotTime.nullable(),
  end_time: snapshotTime.nullable(),
  city: z.enum(['Москва', 'Каспийск']).nullable(),
}).strict();

const itemSchema = z.object({
  // Отсутствие ключа сохраняет контракт старых клиентов; null требует отсутствия строки.
  expected: expectedScheduleSchema.nullable().optional(),
  city: z.enum(['Москва', 'Каспийск']).nullish(),
  work_date: isoDate(),
  is_day_off: z.boolean().optional().default(false),
  start_time: z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/).optional(),
  end_time: z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/).optional(),
}).refine(
  (d) => d.is_day_off === true || (d.start_time !== undefined && d.end_time !== undefined),
  { message: 'start_time and end_time required when is_day_off=false' },
);

const bulkSchema = z.object({
  items: z.array(itemSchema).min(1).max(366),
});

// В старом уникальном ключе нет company_id. Чужая legacy-строка не даёт
// права переписать смену или прикрепление даже для своего сотрудника.
function scheduleKeyConflict() {
  return new HttpError(409, 'График изменился или недоступен. Обновите расписание и повторите попытку', 'SCHEDULE_CHANGED');
}

router.put('/:masterId', requireRole(['owner', 'admin']), requirePermission('schedule.edit'), async (req, res, next) => {
  const client = await pool.connect();
  try {
    const { items } = bulkSchema.parse(req.body);
    await client.query('BEGIN');
    // Общий lock компании берём ДО любых строк: связанные legacy-смены могут
    // иметь NULL в прикреплении, а блокировка только своего сотрудника не защищает соседа.
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1::text, 76328))', [req.auth!.company_id]);

    // Та же блокировка, что у прикреплений: защищает и создание пустого дня,
    // и гонку прямой правки смены с автосменой ассистента.
    const m = await client.query(
      `SELECT id FROM salons.masters WHERE company_id = $1 AND id = $2 FOR UPDATE`,
      [req.auth!.company_id, req.params.masterId],
    );
    if (!m.rows[0]) throw new HttpError(404, 'master not found');

    const companyId = req.auth!.company_id;
    const keys = items.map(it => ({ master_id: req.params.masterId, date: it.work_date }));
    const before = await readScheduleState(client, companyId, keys);
    const original = new Map(before.map(state => [state.date, state.snapshot]));

    // GET перед PUT не защищает от гонки. Проверяем ВСЮ пачку под теми же
    // блокировками, что и запись, до первого INSERT/UPDATE (включая другие даты).
    for (const it of items) {
      if (it.expected === undefined) continue;
      const actual = original.get(it.work_date) ?? null;
      const expected = it.expected;
      if (expected === null ? actual !== null : actual === null
        || actual.is_day_off !== expected.is_day_off || actual.start_time !== expected.start_time
        || actual.end_time !== expected.end_time || actual.city !== expected.city) {
        throw new HttpError(409, 'График изменился. Повторите выбор даты и проверьте смену перед сохранением.', 'SCHEDULE_CHANGED');
      }
    }

    // У занятых дат возвращаем конкретное указание по записям. Если оно
    // отсутствует, прежний запрет переписать город всё равно откатит пачку.
    let cityConflict: HttpError | undefined;
    for (const it of items) {
      const current = await client.query(
        `SELECT city FROM salons.master_schedules WHERE company_id = $1 AND master_id = $2 AND work_date = $3::date`,
        [req.auth!.company_id, req.params.masterId, it.work_date],
      );
      if (it.city !== undefined) {
        const attached = await client.query(
          `SELECT 1 FROM salons.assistant_assignments a
             LEFT JOIN salons.master_schedules linked
               ON linked.company_id = a.company_id AND linked.work_date = a.work_date
              AND linked.master_id = CASE WHEN a.master_id = $3 THEN a.assistant_id ELSE a.master_id END
            WHERE a.company_id = $1 AND a.work_date = $2::date
              AND (a.master_id = $3 OR a.assistant_id = $3)
              AND ((a.city IS NOT NULL AND a.city IS DISTINCT FROM $4::text)
                OR (linked.city IS NOT NULL AND linked.city IS DISTINCT FROM $4::text)) LIMIT 1`,
          [req.auth!.company_id, it.work_date, req.params.masterId, it.city],
        );
        if (attached.rows.length) {
          cityConflict ??= new HttpError(409, 'Сначала снимите прикрепление ассистента на этот день, затем измените город', 'SCHEDULE_CITY_CONFLICT');
        }
      }
      if (it.city && current.rows[0]?.city && it.city !== current.rows[0].city) {
        cityConflict ??= new HttpError(409, 'На этот день уже назначен другой город — сначала очистите город смены', 'SCHEDULE_CITY_CONFLICT');
      }
      const schedule = await client.query(
        `INSERT INTO salons.master_schedules AS ms
           (company_id, master_id, work_date, start_time, end_time, is_day_off, city)
         VALUES ($1, $2, $3::date, $4::time, $5::time, $6, $7::text)
         ON CONFLICT (master_id, work_date) DO UPDATE SET
           city = CASE WHEN $8::boolean THEN EXCLUDED.city ELSE ms.city END,
           start_time = EXCLUDED.start_time,
           end_time   = EXCLUDED.end_time,
           is_day_off = EXCLUDED.is_day_off
           WHERE ms.company_id = EXCLUDED.company_id`,
        [
          req.auth!.company_id,
          req.params.masterId,
          it.work_date,
          it.is_day_off ? null : it.start_time,
          it.is_day_off ? null : it.end_time,
          it.is_day_off,
          it.city ?? null,
          it.city !== undefined,
        ],
      );
      if (!schedule.rowCount) throw scheduleKeyConflict();
    }

    const changes = scheduleChanges(before, await readScheduleState(client, companyId, keys));
    await assertScheduleCompatible(client, companyId, changes);
    if (cityConflict) throw cityConflict;
    await writeScheduleAudit(client, companyId, req.auth!.sub, changes);
    await client.query('COMMIT');
    return res.json({ updated: items.length });
  } catch (e) {
    await client.query('ROLLBACK');
    return next(e);
  } finally {
    client.release();
  }
});

export default router;
