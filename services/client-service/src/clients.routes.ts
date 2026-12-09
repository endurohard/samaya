import { Router } from 'express';
import { z } from 'zod';
import { isoDate } from './validators';
import { authenticate, requireRole } from './middleware';
import {
  listClients, segmentCounts, createClient, updateClient,
  softDelete, restore, getClient, normalizePhone, pickAvatarColor, type Segment,
} from './clients.service';
import { pool } from './db';

const MAX_FILE_BYTES = 15 * 1024 * 1024;
const ALLOWED_MIME = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'application/pdf'] as const;
const fileUploadSchema = z.object({
  file_name: z.string().min(1).max(255),
  mime_type: z.enum(ALLOWED_MIME),
  data_base64: z.string().min(1),
  // Мед.карта: дата сдачи и заключение. Необязательны — клиент через портал
  // присылает файл без них, врач заполняет позже через PATCH.
  taken_at: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  title: z.string().max(200).nullable().optional(),
  doctor_note: z.string().max(2000).nullable().optional(),
});

// Правка записи мед.карты без перезаливки файла: врач дописывает заключение
// или проставляет дату сдачи к уже загруженному анализу.
const fileMetaSchema = z.object({
  taken_at: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  title: z.string().max(200).nullable().optional(),
  doctor_note: z.string().max(2000).nullable().optional(),
});

const router = Router();

const SEGMENTS: Segment[] = ['all', 'regular', 'sleeping', 'missing', 'never', 'new', 'blocked', 'deleted', 'promo'];

router.use(authenticate);

router.get('/', async (req, res, next) => {
  try {
    const segment = (req.query.segment as Segment) || 'all';
    if (!SEGMENTS.includes(segment)) {
      return res.status(400).json({ error: 'invalid segment' });
    }
    const search = typeof req.query.search === 'string' ? req.query.search : undefined;
    // Потолок 200 годится для постраничного списка, но рассылка набирает
    // получателей одним запросом: с ним сегмент молча обрезался до 200
    // человек, и часть клиентов не получала сообщение.
    const limit = Math.min(parseInt(String(req.query.limit ?? '50'), 10) || 50, 5000);
    const offset = parseInt(String(req.query.offset ?? '0'), 10) || 0;

    // Период последнего визита: YYYY-MM-DD. Кривую дату отклоняем, а не
    // игнорируем молча — иначе рассылка уйдёт шире, чем задумал оператор.
    const isDate = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
    const lvFromRaw = req.query.last_visit_from;
    const lvToRaw = req.query.last_visit_to;
    if ((lvFromRaw != null && lvFromRaw !== '' && !isDate(lvFromRaw))
      || (lvToRaw != null && lvToRaw !== '' && !isDate(lvToRaw))) {
      return res.status(400).json({ error: 'invalid date, expected YYYY-MM-DD' });
    }
    const lastVisitFrom = isDate(lvFromRaw) ? lvFromRaw : undefined;
    const lastVisitTo = isDate(lvToRaw) ? lvToRaw : undefined;
    if (lastVisitFrom && lastVisitTo && lastVisitFrom > lastVisitTo) {
      return res.status(400).json({ error: 'last_visit_from is after last_visit_to' });
    }

    const data = await listClients({
      companyId: req.auth!.company_id, segment, search, limit, offset,
      autocomplete: req.query.autocomplete === '1',
      lastVisitFrom, lastVisitTo,
    });
    return res.json(data);
  } catch (err) { return next(err); }
});

router.get('/segments', async (req, res, next) => {
  try {
    const counts = await segmentCounts(req.auth!.company_id);
    return res.json(counts);
  } catch (err) { return next(err); }
});

// ── CSV export (must be before /:id) ──
router.get('/export.csv', async (req, res, next) => {
  try {
    const companyId = req.auth!.company_id;
    const { rows } = await pool.query(
      `SELECT c.phone, c.full_name,
              c.gender, c.birthday, c.email, c.comment,
              c.bonus_balance::float8 AS bonus_balance,
              c.source, c.created_at,
              COALESCE(st.total_visits, 0) AS total_visits,
              COALESCE(st.total_paid, 0)::float8 AS total_spent,
              st.last_visit_at,
              CASE WHEN c.is_blocked THEN 'blocked'
                   WHEN c.is_deleted THEN 'deleted'
                   ELSE 'active' END AS status
       FROM clients.clients c
       LEFT JOIN LATERAL (
         SELECT COUNT(*) AS total_visits,
                SUM(b.total_price - b.discount_amount) AS total_paid,
                MAX(b.completed_at) AS last_visit_at
         FROM bookings.bookings b
         WHERE b.client_id = c.id AND b.status = 'completed'
       ) st ON TRUE
       WHERE c.company_id = $1
       ORDER BY c.created_at DESC`,
      [companyId],
    );

    const escape = (v: unknown) => {
      if (v == null) return '';
      const s = String(v).replace(/"/g, '""');
      return s.includes(',') || s.includes('"') || s.includes('\n') ? `"${s}"` : s;
    };
    const cols = [
      'Телефон', 'Имя', 'Пол', 'Дата рождения', 'Email', 'Комментарий',
      'Бонусы', 'Источник', 'Создан', 'Визиты', 'Выручка', 'Последний визит', 'Статус',
    ];
    const lines = [cols.join(',')];
    for (const r of rows) {
      lines.push([
        r.phone, r.full_name, r.gender, r.birthday, r.email, r.comment,
        r.bonus_balance, r.source,
        r.created_at ? new Date(r.created_at).toISOString().slice(0, 10) : '',
        r.total_visits, r.total_spent,
        r.last_visit_at ? new Date(r.last_visit_at).toISOString().slice(0, 10) : '',
        r.status,
      ].map(escape).join(','));
    }

    const now = new Date().toISOString().slice(0, 10);
    res.set('Content-Type', 'text/csv; charset=utf-8');
    res.set('Content-Disposition', `attachment; filename="clients-${now}.csv"`);
    return res.send('﻿' + lines.join('\r\n')); // BOM for Excel
  } catch (e) { return next(e); }
});

// ── CSV import (must be before /:id) ──
const importRowSchema = z.object({
  phone: z.string().min(5).max(50),
  full_name: z.string().min(1).max(200),
  email: z.string().email().optional().nullable().or(z.literal('').transform(() => null)),
  gender: z.enum(['male', 'female']).optional().nullable().or(z.literal('').transform(() => null)),
  birthday: isoDate().optional().nullable().or(z.literal('').transform(() => null)),
  comment: z.string().max(1000).optional().nullable().or(z.literal('').transform(() => null)),
});
const importSchema = z.object({
  rows: z.array(importRowSchema).min(1).max(5000),
});

router.post('/import', requireRole('admin', 'owner'), async (req, res, next) => {
  try {
    const { rows } = importSchema.parse(req.body);
    const companyId = req.auth!.company_id;
    let created = 0; let updated = 0; const errors: { row: number; error: string }[] = [];

    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      try {
        const phone = normalizePhone(r.phone);
        const result = await pool.query(
          `INSERT INTO clients.clients
             (company_id, phone, full_name, email, gender, birthday, comment,
              avatar_color, source)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'import')
           ON CONFLICT (company_id, phone) DO UPDATE SET
             full_name   = COALESCE(NULLIF(EXCLUDED.full_name,''), clients.clients.full_name),
             email       = COALESCE(NULLIF(EXCLUDED.email::text,''), clients.clients.email::text),
             gender      = COALESCE(EXCLUDED.gender, clients.clients.gender),
             birthday    = COALESCE(EXCLUDED.birthday, clients.clients.birthday),
             comment     = COALESCE(NULLIF(EXCLUDED.comment,''), clients.clients.comment),
             updated_at  = NOW()
           RETURNING (xmax = 0) AS inserted`,
          [
            companyId, phone, r.full_name,
            r.email ?? null, r.gender ?? null, r.birthday ?? null, r.comment ?? null,
            pickAvatarColor(phone),
          ],
        );
        if (result.rows[0]?.inserted) created++; else updated++;
      } catch (e) {
        errors.push({ row: i + 1, error: (e as Error).message.slice(0, 100) });
      }
    }
    return res.json({ created, updated, errors, total: rows.length });
  } catch (e) { return next(e); }
});

router.get('/:id', async (req, res, next) => {
  try {
    const client = await getClient(req.auth!.company_id, req.params.id);
    return res.json(client);
  } catch (err) { return next(err); }
});

const createSchema = z.object({
  phone: z.string().min(5),
  full_name: z.string().min(1),
  birthday: z.string().optional().nullable(),
  gender: z.enum(['male', 'female']).optional().nullable(),
  email: z.string().email().optional().nullable().or(z.literal('').transform(() => null)),
  comment: z.string().optional().nullable(),
  source: z.enum(['admin', 'public_widget', 'import', 'master']).optional(),
});

router.post('/', requireRole('admin', 'master'), async (req, res, next) => {
  try {
    const input = createSchema.parse(req.body);
    const id = await createClient({ company_id: req.auth!.company_id, ...input });
    return res.status(201).json({ id });
  } catch (err) { return next(err); }
});

const updateSchema = createSchema.partial().extend({
  is_blocked: z.boolean().optional(),
  bonus_balance: z.number().optional(),
});

router.put('/:id', requireRole('admin', 'master'), async (req, res, next) => {
  try {
    const patch = updateSchema.parse(req.body);
    await updateClient(req.auth!.company_id, req.params.id, patch);
    return res.json({ ok: true });
  } catch (err) { return next(err); }
});

router.delete('/:id', requireRole('admin'), async (req, res, next) => {
  try {
    await softDelete(req.auth!.company_id, req.params.id);
    return res.json({ ok: true });
  } catch (err) { return next(err); }
});

router.post('/:id/restore', requireRole('admin'), async (req, res, next) => {
  try {
    await restore(req.auth!.company_id, req.params.id);
    return res.json({ ok: true });
  } catch (err) { return next(err); }
});

// ── File (analyzes) endpoints ──

// GET /:id/upload-link  — returns the client's upload token and portal URL
router.get('/:id/upload-link', async (req, res, next) => {
  try {
    const r = await pool.query(
      `SELECT upload_token FROM clients.clients WHERE company_id = $1 AND id = $2 AND is_deleted = FALSE`,
      [req.auth!.company_id, req.params.id],
    );
    if (!r.rows[0]) return res.status(404).json({ error: 'not_found' });
    return res.json({ upload_token: r.rows[0].upload_token });
  } catch (e) { return next(e); }
});

// POST /:id/regenerate-portal-token  — перевыпуск токена портала (если ссылка утекла)
router.post('/:id/regenerate-portal-token', requireRole('admin'), async (req, res, next) => {
  try {
    const r = await pool.query(
      `UPDATE clients.clients SET upload_token = uuid_generate_v4()
       WHERE company_id = $1 AND id = $2 AND is_deleted = FALSE
       RETURNING upload_token`,
      [req.auth!.company_id, req.params.id],
    );
    if (!r.rows[0]) return res.status(404).json({ error: 'not_found' });
    return res.json({ upload_token: r.rows[0].upload_token });
  } catch (e) { return next(e); }
});

// GET /:id/files — файлы клиента (мед.карта): анализы, снимки, документы.
// Сортировка по дате сдачи, новые сверху; у файлов без taken_at (прислал
// клиент через портал, дату ещё не проставили) берётся дата загрузки.
router.get('/:id/files', async (req, res, next) => {
  try {
    const r = await pool.query(
      `SELECT id, file_name, mime_type, file_size, uploaded_by, created_at,
              taken_at, title, doctor_note
       FROM clients.client_files
       WHERE client_id = $1 AND company_id = $2
       ORDER BY COALESCE(taken_at, created_at::date) DESC, created_at DESC`,
      [req.params.id, req.auth!.company_id],
    );
    return res.json({ items: r.rows });
  } catch (e) { return next(e); }
});

// POST /:id/files  — admin uploads a file on behalf of client
router.post('/:id/files', requireRole('admin', 'master'), async (req, res, next) => {
  try {
    const input = fileUploadSchema.parse(req.body);
    const buf = Buffer.from(input.data_base64, 'base64');
    if (buf.length > MAX_FILE_BYTES) {
      return res.status(413).json({ error: 'file_too_large', max_mb: 15 });
    }
    const userRow = await pool.query(
      `SELECT full_name FROM users.users WHERE id = $1`,
      [req.auth!.sub],
    );
    const uploaderName = userRow.rows[0]?.full_name || req.auth!.role;
    const ins = await pool.query(
      `INSERT INTO clients.client_files
         (company_id, client_id, file_name, mime_type, file_size, file_data, uploaded_by,
          taken_at, title, doctor_note)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
       RETURNING id, file_name, mime_type, file_size, created_at,
                 taken_at, title, doctor_note`,
      [req.auth!.company_id, req.params.id, input.file_name, input.mime_type,
       buf.length, buf, uploaderName,
       input.taken_at ?? null, input.title ?? null, input.doctor_note ?? null],
    );
    return res.status(201).json(ins.rows[0]);
  } catch (e) { return next(e); }
});

// GET /:id/files/:fileId  — download file
router.get('/:id/files/:fileId', async (req, res, next) => {
  try {
    const r = await pool.query(
      `SELECT file_name, mime_type, file_data
       FROM clients.client_files WHERE id = $1 AND client_id = $2 AND company_id = $3`,
      [req.params.fileId, req.params.id, req.auth!.company_id],
    );
    if (!r.rows[0]) return res.status(404).json({ error: 'not_found' });
    res.set('Content-Type', r.rows[0].mime_type);
    res.set('Content-Disposition', `inline; filename="${r.rows[0].file_name}"`);
    return res.send(r.rows[0].file_data);
  } catch (e) { return next(e); }
});

// PATCH /:id/files/:fileId — правка полей мед.карты (дата, название, комментарий).
// Сам файл не трогаем: врач дописывает заключение к уже загруженному анализу.
router.patch('/:id/files/:fileId', requireRole('admin', 'master'), async (req, res, next) => {
  try {
    const input = fileMetaSchema.parse(req.body);
    // Флаг «поле пришло в теле» на каждое поле: не переданное остаётся как
    // было, а явный null очищает — иначе нельзя было бы стереть ошибочный
    // комментарий, а COALESCE не различает «не передано» и «передан null».
    const r = await pool.query(
      `UPDATE clients.client_files
          SET taken_at    = CASE WHEN $4::boolean THEN $5::date ELSE taken_at END,
              title       = CASE WHEN $6::boolean THEN $7::text ELSE title END,
              doctor_note = CASE WHEN $8::boolean THEN $9::text ELSE doctor_note END
        WHERE id = $1 AND client_id = $2 AND company_id = $3
        RETURNING id, file_name, mime_type, file_size, created_at,
                  taken_at, title, doctor_note`,
      [req.params.fileId, req.params.id, req.auth!.company_id,
       'taken_at' in input, input.taken_at ?? null,
       'title' in input, input.title ?? null,
       'doctor_note' in input, input.doctor_note ?? null],
    );
    if (!r.rows[0]) return res.status(404).json({ error: 'not_found' });
    return res.json(r.rows[0]);
  } catch (e) { return next(e); }
});

// DELETE /:id/files/:fileId  — delete file
router.delete('/:id/files/:fileId', requireRole('admin', 'master'), async (req, res, next) => {
  try {
    await pool.query(
      `DELETE FROM clients.client_files WHERE id = $1 AND client_id = $2 AND company_id = $3`,
      [req.params.fileId, req.params.id, req.auth!.company_id],
    );
    return res.json({ ok: true });
  } catch (e) { return next(e); }
});

// ===== Лицевой счёт клиента: пополнение + история =====
const topupSchema = z.object({
  amount: z.number().positive(),
  // финансовый счёт (нал/безнал); если задан — пишем доход в кассу
  account_id: z.string().uuid().nullable().optional(),
  note: z.string().max(500).optional(),
});

router.post('/:id/balance/topup', requireRole('admin', 'owner'), async (req, res, next) => {
  const cx = await pool.connect();
  try {
    const input = topupSchema.parse(req.body);
    const companyId = req.auth!.company_id;
    const clientId = req.params.id;
    await cx.query('BEGIN');
    const cli = await cx.query(
      `SELECT id FROM clients.clients WHERE company_id = $1 AND id = $2 AND is_deleted = FALSE`,
      [companyId, clientId],
    );
    if (!cli.rows[0]) { await cx.query('ROLLBACK'); return res.status(404).json({ error: 'client not found' }); }

    let payment_method: string | null = null;
    let financeOpId: string | null = null;
    if (input.account_id) {
      const acc = await cx.query(
        `SELECT id, type FROM finance.accounts WHERE company_id = $1 AND id = $2`,
        [companyId, input.account_id],
      );
      if (!acc.rows[0]) { await cx.query('ROLLBACK'); return res.status(400).json({ error: 'invalid account_id' }); }
      payment_method = acc.rows[0].type === 'cash' ? 'cash' : 'cashless';
      const fop = await cx.query(
        `INSERT INTO finance.operations (company_id, account_id, kind, amount, op_date, note, created_by_user_id)
         VALUES ($1, $2, 'income', $3, CURRENT_DATE, $4, $5) RETURNING id`,
        [companyId, input.account_id, input.amount, input.note || 'Пополнение баланса клиента', req.auth!.sub],
      );
      financeOpId = fop.rows[0].id;
      await cx.query(
        `UPDATE finance.accounts SET current_balance = current_balance + $1 WHERE id = $2 AND company_id = $3`,
        [input.amount, input.account_id, companyId],
      );
    }
    const upd = await cx.query(
      `UPDATE clients.clients SET balance = balance + $1, updated_at = NOW()
       WHERE company_id = $2 AND id = $3 RETURNING balance::float8 AS balance`,
      [input.amount, companyId, clientId],
    );
    await cx.query(
      `INSERT INTO clients.balance_operations
         (company_id, client_id, kind, amount, payment_method, finance_op_id, note, created_by)
       VALUES ($1, $2, 'topup', $3, $4, $5, $6, $7)`,
      [companyId, clientId, input.amount, payment_method, financeOpId, input.note || null, req.auth!.sub],
    );
    await cx.query('COMMIT');
    return res.json({ balance: upd.rows[0].balance });
  } catch (e) {
    await cx.query('ROLLBACK').catch(() => {});
    return next(e);
  } finally {
    cx.release();
  }
});

router.get('/:id/balance/operations', async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT id, kind, amount::float8 AS amount, payment_method, note, created_at
       FROM clients.balance_operations
       WHERE company_id = $1 AND client_id = $2
       ORDER BY created_at DESC LIMIT 200`,
      [req.auth!.company_id, req.params.id],
    );
    return res.json({ items: rows });
  } catch (e) { return next(e); }
});

// ===== Аналитика пополнений: нал/безнал + по дням (касса по дням) =====
router.get('/balance/topups-report', async (req, res, next) => {
  try {
    const from = String(req.query.from || '');
    const to = String(req.query.to || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) {
      return res.status(400).json({ error: 'from/to (YYYY-MM-DD) required' });
    }
    const companyId = req.auth!.company_id;
    const totals = await pool.query(
      `SELECT
         COALESCE(SUM(amount) FILTER (WHERE payment_method = 'cash'), 0)::float8     AS cash,
         COALESCE(SUM(amount) FILTER (WHERE payment_method = 'cashless'), 0)::float8 AS cashless,
         COALESCE(SUM(amount), 0)::float8                                            AS total,
         COUNT(*)::int                                                               AS count
       FROM clients.balance_operations
       WHERE company_id = $1 AND kind = 'topup'
         AND created_at >= $2::date AND created_at < ($3::date + INTERVAL '1 day')`,
      [companyId, from, to],
    );
    const byDay = await pool.query(
      // to_char, а не ::date: node-pg отдаёт date как JS Date, и в JSON он
      // уходит меткой времени в UTC — в отчёте дата съезжала на день назад.
      `SELECT to_char(created_at, 'YYYY-MM-DD') AS day,
              COALESCE(SUM(amount) FILTER (WHERE payment_method = 'cash'), 0)::float8     AS cash,
              COALESCE(SUM(amount) FILTER (WHERE payment_method = 'cashless'), 0)::float8 AS cashless,
              COALESCE(SUM(amount), 0)::float8                                            AS total
       FROM clients.balance_operations
       WHERE company_id = $1 AND kind = 'topup'
         AND created_at >= $2::date AND created_at < ($3::date + INTERVAL '1 day')
       GROUP BY day ORDER BY day`,
      [companyId, from, to],
    );
    return res.json({ totals: totals.rows[0], by_day: byDay.rows });
  } catch (e) { return next(e); }
});

export default router;
