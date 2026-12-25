import { Router } from 'express';
import type { Request as ExpressRequest } from 'express';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { isoDate } from '../validators';
import { pool } from '../db';
import { authenticate, requireRole, requirePermission, requireBookingPayment, HttpError } from '../middleware';
import { canBackdateBooking } from '../booking-permissions';
import { loadServiceSnapshots, assertMaster, assertMasterActor, assertNoTimeBlock, assertBookingWithinSchedule, getCompanyTimezone } from '../services';
import { logBookingChange, diffFields } from '../audit';
import { config } from '../config';
import { sendMail, buildReviewEmail } from '../mailer';
import { notifyMasterNewBooking } from '../notify';
import { findOrCreateClientId, normalizePhone } from '../client-link';
import { refundBookingToBalance } from '../balance-refund';
import { collectBookingPayment, redeemBookingCertificate } from '../payment-intent';

const router = Router();
router.use(authenticate);

// Возвраты хранятся отдельно от неизменяемых исходных оплат. Legacy-отмены
// удаляли оплаты: их остаток ограничиваем нулём, а не показываем отрицательным.
const paidTotalSql = `GREATEST(0,
  COALESCE((SELECT SUM(bp.amount)::float8 FROM bookings.booking_payments bp
    WHERE bp.company_id = b.company_id AND bp.booking_id = b.id), 0)
  - COALESCE((SELECT SUM(bo.amount)::float8 FROM clients.balance_operations bo
    WHERE bo.company_id = b.company_id AND bo.booking_id = b.id AND bo.kind = 'refund'), 0))`;

// ===== List bookings =====
const listSchema = z.object({
  city: z.enum(['Москва', 'Каспийск']).optional(),
  from: isoDate(),
  to: isoDate(),
  master_id: z.string().uuid().optional(),
  client_phone: z.string().min(5).optional(),
  client_id: z.string().uuid().optional(),
  status: z.enum(['pending', 'confirmed', 'completed', 'canceled', 'no_show']).optional(),
  limit: z.coerce.number().int().min(1).max(500).optional(),
  // По какому полю фильтровать период. Журналу нужен план дня (starts_at),
  // зарплате — факт закрытия (completed_at), иначе запись, начатая 31-го и
  // закрытая 1-го, попадёт в зарплату одного месяца, а в выручку — другого.
  by: z.enum(['starts', 'completed']).default('starts'),
});

const bookingListLocalDateSql = (field: 'b.starts_at' | 'b.completed_at') =>
  `COALESCE(timezone($4::text, ${field}), timezone($5::interval, ${field}))::date`;

router.get('/', async (req, res, next) => {
  try {
    const q = listSchema.parse(req.query);
    const companyId = req.auth!.company_id;
    const profileTimezone = await getCompanyTimezone(pool, companyId);
    const offset = config.COMPANY_TZ_OFFSET;
    const params: unknown[] = [companyId, q.from, q.to, profileTimezone, offset];
    const dateField = q.by === 'completed' ? 'b.completed_at' : 'b.starts_at';
    // Грубые UTC-границы используют индекс, а локальная дата проверяется
    // отдельно: в некоторых зонах даже полночь может повториться при DST.
    let where = `b.company_id = $1
      AND ${dateField} >= (($2::date - 1)::timestamp AT TIME ZONE 'UTC')
      AND ${dateField} < (($3::date + 2)::timestamp AT TIME ZONE 'UTC')
      AND ${bookingListLocalDateSql(dateField)} BETWEEN $2::date AND $3::date`;
    if (q.master_id) {
      params.push(q.master_id);
      where += ` AND b.master_id = $${params.length}`;
    }
    if (q.city) {
      params.push(q.city);
      where += ` AND b.city = $${params.length}`;
    }
    if (q.client_phone) {
      // Нормализуем фильтр — телефоны в записях хранятся нормализованными.
      params.push(normalizePhone(q.client_phone));
      where += ` AND b.client_phone = $${params.length}`;
    }
    if (q.client_id) {
      params.push(q.client_id);
      where += ` AND b.client_id = $${params.length}`;
    }
    if (q.status) {
      params.push(q.status);
      where += ` AND b.status = $${params.length}`;
    }
    let limitClause = '';
    if (q.limit) {
      params.push(q.limit);
      limitClause = ` LIMIT $${params.length}`;
    }

    const { rows } = await pool.query(
      `SELECT b.id, b.city, b.master_id, b.manager_id, b.client_id, b.client_phone, b.client_name,
              b.starts_at, b.ends_at, b.status, b.notes, b.total_price::float8 AS total_price,
              b.source, b.created_at, b.updated_at, b.canceled_at, b.completed_at,
              b.paid_at, b.payment_method, b.color,
              b.discount_pct::float8 AS discount_pct,
              b.discount_amount::float8 AS discount_amount,
              -- Фактически проведённая оплата. Брать total_price нельзя:
              -- цену записи правят после продажи, и «оплачено» в карточке
              -- менялось вместе с ней, показывая деньги, которых в кассе нет.
              ${paidTotalSql} AS paid_total,
              COALESCE(m.display_name, '') AS master_name,
              CASE
                WHEN b.status NOT IN ('pending', 'confirmed') THEN ARRAY[]::text[]
                WHEN s.id IS NULL THEN ARRAY['missing_shift']
                WHEN s.is_day_off THEN ARRAY['day_off']
                ELSE array_remove(ARRAY[
                  CASE WHEN (b.starts_at >= salons.schedule_wall_instant(s.work_date + s.start_time, $4::text, $5::interval)
                         AND b.ends_at <= salons.schedule_wall_instant(s.work_date + s.end_time, $4::text, $5::interval)) IS NOT TRUE
                       THEN 'outside_shift' END,
                  CASE WHEN b.city <> s.city THEN 'city_mismatch' END
                ], NULL)
              END AS schedule_conflicts,
              COALESCE(
                (SELECT json_agg(json_build_object(
                    'service_id', bs.service_id,
                    'service_name', bs.service_name,
                    'price', bs.price::float8,
                    'duration_minutes', bs.duration_minutes,
                    'manager_id', bs.manager_id
                  ) ORDER BY bs.sort_order, bs.service_name)
                  FROM bookings.booking_services bs WHERE bs.booking_id = b.id),
                '[]'::json
              ) AS services
       FROM bookings.bookings b
       LEFT JOIN salons.masters m ON m.id = b.master_id AND m.company_id = b.company_id
       LEFT JOIN salons.master_schedules s ON s.company_id = b.company_id AND s.master_id = b.master_id
         AND b.status IN ('pending', 'confirmed') AND s.work_date = ${bookingListLocalDateSql('b.starts_at')}
       WHERE ${where}
       ORDER BY b.starts_at${limitClause}`,
      params,
    );
    return res.json({ items: rows, meta: { timezone: profileTimezone ?? offset } });
  } catch (e) { return next(e); }
});

// ===== Sales list (completed bookings) =====
const salesListSchema = z.object({
  from: isoDate().optional(),
  to: isoDate().optional(),
  master_id: z.string().uuid().optional(),
  payment_method: z.enum(['cash', 'card', 'online']).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(200),
});

router.get('/sales', async (req, res, next) => {
  try {
    const q = salesListSchema.parse(req.query);
    const params: unknown[] = [req.auth!.company_id];
    let where = `b.company_id = $1 AND b.status = 'completed'`;
    if (q.from) { params.push(q.from); where += ` AND b.completed_at >= $${params.length}::date`; }
    if (q.to)   { params.push(q.to);   where += ` AND b.completed_at <  ($${params.length}::date + INTERVAL '1 day')`; }
    if (q.master_id) { params.push(q.master_id); where += ` AND b.master_id = $${params.length}`; }
    if (q.payment_method) { params.push(q.payment_method); where += ` AND b.payment_method = $${params.length}`; }
    params.push(q.limit);

    const { rows } = await pool.query(
      `SELECT b.id, b.master_id, b.client_id, b.client_name, b.client_phone,
              b.starts_at, b.ends_at, b.completed_at,
              b.total_price::float8 AS total_price,
              b.discount_pct::float8 AS discount_pct,
              b.discount_amount::float8 AS discount_amount,
              (b.total_price - b.discount_amount)::float8 AS paid_amount,
              b.payment_method, b.notes,
              COALESCE(
                (SELECT json_agg(json_build_object(
                    'service_name', bs.service_name,
                    'price', bs.price::float8
                  ) ORDER BY bs.sort_order)
                 FROM bookings.booking_services bs WHERE bs.booking_id = b.id),
                '[]'::json
              ) AS services
       FROM bookings.bookings b
       WHERE ${where}
       ORDER BY b.completed_at DESC
       LIMIT $${params.length}`,
      params,
    );

    const totals = rows.reduce(
      (acc, r) => ({ revenue: acc.revenue + r.paid_amount, count: acc.count + 1 }),
      { revenue: 0, count: 0 },
    );

    return res.json({ items: rows, totals });
  } catch (e) { return next(e); }
});

// ===== CSV Export =====
const exportSchema = z.object({
  from: isoDate(),
  to: isoDate(),
  status: z.enum(['pending', 'confirmed', 'completed', 'canceled', 'no_show']).optional(),
});

router.get('/export.csv', async (req, res, next) => {
  try {
    const q = exportSchema.parse(req.query);
    const companyId = req.auth!.company_id;
    const params: unknown[] = [companyId, q.from, q.to];
    let where = `b.company_id = $1
      AND b.starts_at >= $2::date
      AND b.starts_at < ($3::date + INTERVAL '1 day')`;
    if (q.status) { params.push(q.status); where += ` AND b.status = $${params.length}`; }

    const { rows } = await pool.query(
      `SELECT b.starts_at, b.ends_at, b.status,
              b.client_name, b.client_phone,
              COALESCE(m.display_name, '') AS master_name,
              b.total_price::float8, b.discount_amount::float8,
              (b.total_price - b.discount_amount)::float8 AS paid_amount,
              b.payment_method, b.notes, b.source,
              COALESCE(
                (SELECT string_agg(bs.service_name, '; ' ORDER BY bs.sort_order)
                 FROM bookings.booking_services bs WHERE bs.booking_id = b.id),
                ''
              ) AS services
       FROM bookings.bookings b
       LEFT JOIN salons.masters m ON m.id = b.master_id
       WHERE ${where}
       ORDER BY b.starts_at`,
      params,
    );

    const esc = (v: unknown) => {
      if (v == null) return '';
      const s = String(v).replace(/"/g, '""');
      return s.includes(',') || s.includes('"') || s.includes('\n') ? `"${s}"` : s;
    };
    const STATUS_RU: Record<string, string> = {
      pending: 'Ожидает', confirmed: 'Подтверждена', completed: 'Выполнена',
      canceled: 'Отменена', no_show: 'Не пришёл',
    };
    const cols = [
      'Дата', 'Начало', 'Окончание', 'Статус', 'Клиент', 'Телефон',
      'Мастер', 'Услуги', 'Сумма', 'Скидка', 'Оплачено', 'Способ оплаты', 'Источник', 'Примечание',
    ];
    const lines = [cols.join(',')];
    for (const r of rows) {
      const d = new Date(r.starts_at);
      lines.push([
        d.toISOString().slice(0, 10),
        d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Moscow' }),
        new Date(r.ends_at).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Moscow' }),
        STATUS_RU[r.status] ?? r.status,
        r.client_name, r.client_phone, r.master_name, r.services,
        r.total_price, r.discount_amount, r.paid_amount,
        r.payment_method ?? '', r.source ?? '', r.notes ?? '',
      ].map(esc).join(','));
    }

    const suffix = `${q.from}_${q.to}`;
    res.set('Content-Type', 'text/csv; charset=utf-8');
    res.set('Content-Disposition', `attachment; filename="bookings-${suffix}.csv"`);
    return res.send('﻿' + lines.join('\r\n'));
  } catch (e) { return next(e); }
});

// ===== Analytics =====
const analyticsSchema = z.object({
  from: isoDate(),
  to: isoDate(),
});

router.get('/analytics', async (req, res, next) => {
  try {
    const q = analyticsSchema.parse(req.query);
    const companyId = req.auth!.company_id;

    const [kpiRes, byDayRes, byMasterRes, byServiceRes] = await Promise.all([
      // Overall KPIs
      pool.query(
        `SELECT
           COUNT(*) FILTER (WHERE status = 'completed') AS sales_count,
           COALESCE(SUM(total_price - discount_amount) FILTER (WHERE status = 'completed'), 0)::float8 AS revenue,
           COUNT(*) FILTER (WHERE status IN ('pending','confirmed')) AS active_count,
           COUNT(*) FILTER (WHERE status = 'canceled') AS canceled_count,
           COUNT(*) FILTER (WHERE status = 'no_show') AS no_show_count
         FROM bookings.bookings
         WHERE company_id = $1 AND starts_at >= $2::date AND starts_at < ($3::date + INTERVAL '1 day')`,
        [companyId, q.from, q.to],
      ),
      // Revenue by day
      pool.query(
        // to_char, а не ::date: node-pg отдаёт date как JS Date, в JSON он
        // уходит меткой времени в UTC — фронт получал «2026-08-27T21:00:00Z»
        // вместо «2026-08-28» и рисовал NaN, да ещё и днём раньше.
        `SELECT to_char(starts_at, 'YYYY-MM-DD') AS day,
                COUNT(*) FILTER (WHERE status = 'completed') AS sales,
                COALESCE(SUM(total_price - discount_amount) FILTER (WHERE status = 'completed'), 0)::float8 AS revenue
         FROM bookings.bookings
         WHERE company_id = $1 AND starts_at >= $2::date AND starts_at < ($3::date + INTERVAL '1 day')
         GROUP BY day ORDER BY day`,
        [companyId, q.from, q.to],
      ),
      // Revenue by master
      pool.query(
        `SELECT b.master_id,
                COUNT(*) FILTER (WHERE b.status = 'completed') AS sales,
                COALESCE(SUM(b.total_price - b.discount_amount) FILTER (WHERE b.status = 'completed'), 0)::float8 AS revenue
         FROM bookings.bookings b
         WHERE b.company_id = $1 AND b.starts_at >= $2::date AND b.starts_at < ($3::date + INTERVAL '1 day')
         GROUP BY b.master_id
         ORDER BY revenue DESC LIMIT 20`,
        [companyId, q.from, q.to],
      ),
      // Top services
      pool.query(
        `SELECT bs.service_name,
                COUNT(*) AS bookings_count,
                COALESCE(SUM(bs.price), 0)::float8 AS revenue
         FROM bookings.booking_services bs
         JOIN bookings.bookings b ON b.id = bs.booking_id
         WHERE b.company_id = $1
           AND b.starts_at >= $2::date AND b.starts_at < ($3::date + INTERVAL '1 day')
           AND b.status = 'completed'
         GROUP BY bs.service_name
         ORDER BY revenue DESC LIMIT 10`,
        [companyId, q.from, q.to],
      ),
    ]);

    return res.json({
      kpi: kpiRes.rows[0],
      by_day: byDayRes.rows,
      by_master: byMasterRes.rows,
      top_services: byServiceRes.rows,
    });
  } catch (e) { return next(e); }
});

// ===== Retention analytics =====
router.get('/retention', async (req, res, next) => {
  try {
    const companyId = req.auth!.company_id;

    const summaryRes = await pool.query(
      `WITH combined AS (
         SELECT MAX(client_id::text)::uuid AS client_id,
                MAX(client_phone) AS client_phone,
                MAX(client_name) AS client_name,
                COUNT(*) AS visits,
                MAX(completed_at) AS last_visit
         FROM bookings.bookings
         WHERE company_id = $1
           AND status = 'completed'
           AND (client_id IS NOT NULL OR client_phone IS NOT NULL)
         GROUP BY COALESCE(client_id::text, client_phone)
       )
       SELECT
         COUNT(*)                                                                         AS total,
         COUNT(*) FILTER (WHERE visits = 1)                                              AS one_time,
         COUNT(*) FILTER (WHERE visits BETWEEN 2 AND 3)                                 AS two_three,
         COUNT(*) FILTER (WHERE visits >= 4)                                             AS loyal,
         COUNT(*) FILTER (WHERE last_visit < NOW() - INTERVAL '30 days')               AS at_risk_30,
         COUNT(*) FILTER (WHERE last_visit < NOW() - INTERVAL '60 days')               AS at_risk_60,
         COUNT(*) FILTER (WHERE last_visit < NOW() - INTERVAL '90 days')               AS at_risk_90,
         ROUND(AVG(visits)::numeric, 1)                                                  AS avg_visits,
         ROUND(
           COUNT(*) FILTER (WHERE visits > 1)::numeric / NULLIF(COUNT(*), 0) * 100, 1
         )                                                                                AS return_rate
       FROM combined`,
      [companyId],
    );

    const atRiskRes = await pool.query(
      `WITH combined AS (
         SELECT MAX(client_id::text)::uuid AS client_id,
                MAX(client_phone) AS client_phone,
                MAX(client_name) AS client_name,
                COUNT(*) AS visits,
                MAX(completed_at) AS last_visit
         FROM bookings.bookings
         WHERE company_id = $1
           AND status = 'completed'
           AND (client_id IS NOT NULL OR client_phone IS NOT NULL)
         GROUP BY COALESCE(client_id::text, client_phone)
       )
       SELECT client_id, client_phone, client_name,
              visits::int,
              last_visit,
              EXTRACT(DAYS FROM NOW() - last_visit)::int AS days_since
       FROM combined
       WHERE last_visit < NOW() - INTERVAL '30 days'
       ORDER BY last_visit ASC
       LIMIT 30`,
      [companyId],
    );

    return res.json({
      summary: summaryRes.rows[0],
      at_risk: atRiskRes.rows,
    });
  } catch (e) { return next(e); }
});

// ===== Master report =====
router.get('/analytics/masters', async (req, res, next) => {
  try {
    const q = analyticsSchema.parse(req.query);
    const companyId = req.auth!.company_id;

    const [mastersRes, servicesRes] = await Promise.all([
      pool.query(
        `SELECT
           b.master_id,
           m.display_name                                                              AS master_name,
           COUNT(*) FILTER (WHERE b.status = 'completed')::int                        AS visits,
           COUNT(*) FILTER (WHERE b.status = 'no_show')::int                          AS no_shows,
           COUNT(*) FILTER (WHERE b.status = 'canceled')::int                         AS cancels,
           COALESCE(SUM(b.total_price - b.discount_amount)
             FILTER (WHERE b.status = 'completed'), 0)::float8                        AS revenue,
           CASE WHEN COUNT(*) FILTER (WHERE b.status = 'completed') > 0
             THEN ROUND((SUM(b.total_price - b.discount_amount)
               FILTER (WHERE b.status = 'completed') /
               COUNT(*) FILTER (WHERE b.status = 'completed'))::numeric, 0)::float8
             ELSE 0 END                                                                AS avg_check,
           COUNT(DISTINCT b.client_id) FILTER (WHERE b.status = 'completed')::int     AS unique_clients,
           ROUND(AVG(r.rating)::numeric, 1)::float8                                   AS avg_rating,
           COUNT(r.id)::int                                                            AS review_count
         FROM bookings.bookings b
         LEFT JOIN salons.masters m ON m.id = b.master_id
         LEFT JOIN bookings.reviews r ON r.booking_id = b.id
         WHERE b.company_id = $1
           AND b.starts_at >= $2::date AND b.starts_at < ($3::date + INTERVAL '1 day')
         GROUP BY b.master_id, m.display_name
         ORDER BY revenue DESC`,
        [companyId, q.from, q.to],
      ),
      // Per-master service breakdown
      pool.query(
        `SELECT
           b.master_id,
           bs.service_name,
           COUNT(*)::int                         AS count,
           COALESCE(SUM(bs.price), 0)::float8   AS revenue
         FROM bookings.booking_services bs
         JOIN bookings.bookings b ON b.id = bs.booking_id
         WHERE b.company_id = $1
           AND b.starts_at >= $2::date AND b.starts_at < ($3::date + INTERVAL '1 day')
           AND b.status = 'completed'
         GROUP BY b.master_id, bs.service_name
         ORDER BY b.master_id, revenue DESC`,
        [companyId, q.from, q.to],
      ),
    ]);

    // Attach services to each master row
    const servicesByMaster: Record<string, typeof servicesRes.rows> = {};
    for (const s of servicesRes.rows) {
      if (!servicesByMaster[s.master_id]) servicesByMaster[s.master_id] = [];
      servicesByMaster[s.master_id].push(s);
    }
    const masters = mastersRes.rows.map((m) => ({
      ...m,
      services: servicesByMaster[m.master_id] ?? [],
    }));

    return res.json({ masters });
  } catch (e) { return next(e); }
});

// ===== Service report (отчёт по услугам) =====
router.get('/analytics/services', async (req, res, next) => {
  try {
    const q = analyticsSchema.parse(req.query);
    const companyId = req.auth!.company_id;
    const { rows } = await pool.query(
      `SELECT bs.service_id,
              bs.service_name,
              COUNT(*)::int                                                            AS count,
              COALESCE(SUM(bs.price), 0)::float8                                       AS revenue,
              CASE WHEN COUNT(*) > 0
                THEN ROUND((SUM(bs.price) / COUNT(*))::numeric, 0)::float8
                ELSE 0 END                                                              AS avg_price
       FROM bookings.booking_services bs
       JOIN bookings.bookings b ON b.id = bs.booking_id
       WHERE b.company_id = $1
         AND b.starts_at >= $2::date AND b.starts_at < ($3::date + INTERVAL '1 day')
         AND b.status = 'completed'
       GROUP BY bs.service_id, bs.service_name
       ORDER BY revenue DESC`,
      [companyId, q.from, q.to],
    );
    return res.json({ services: rows });
  } catch (e) { return next(e); }
});

// ===== Возвращаемость по услугам / группам услуг =====
// Общий /retention отвечает «возвращается ли клиент в салон». Здесь другой
// вопрос: за какими процедурами возвращаются. Лазерная эпиляция — курс из
// 6-10 визитов, липосакция — разовая; сравнивать их одной цифрой бессмысленно,
// поэтому разрез по категории (аппарату) или конкретной услуге.
const retentionByServiceSchema = z.object({
  from: isoDate().optional(),
  to: isoDate().optional(),
  group_by: z.enum(['category', 'service']).default('category'),
  // Клиент считается «ушедшим», если с последнего визита прошло больше N дней.
  churn_days: z.coerce.number().int().min(7).max(730).default(180),
});

router.get('/analytics/retention-by-service', async (req, res, next) => {
  try {
    const q = retentionByServiceSchema.parse(req.query);
    const companyId = req.auth!.company_id;
    const byCategory = q.group_by === 'category';

    const params: unknown[] = [companyId, `${q.churn_days} days`];
    let period = '';
    if (q.from) { params.push(q.from); period += ` AND b.completed_at >= $${params.length}::date`; }
    if (q.to) { params.push(q.to); period += ` AND b.completed_at < ($${params.length}::date + INTERVAL '1 day')`; }

    // Категорию берём из текущего справочника услуг: в снимке booking_services
    // её нет, а услуга могла быть переименована или удалена — тогда «Без категории».
    const groupKey = byCategory
      ? `COALESCE(c.id::text, 'none')`
      : `bs.service_id::text`;

    const { rows } = await pool.query(
      `WITH visits AS (
         SELECT ${groupKey} AS group_key,
                ${byCategory ? `COALESCE(c.name, 'Без категории')` : `bs.service_name`} AS group_name,
                COALESCE(b.client_id::text, b.client_phone) AS client_key,
                b.completed_at,
                bs.price
         FROM bookings.bookings b
         JOIN bookings.booking_services bs ON bs.booking_id = b.id
         LEFT JOIN salons.services s ON s.id = bs.service_id
         LEFT JOIN salons.service_categories c ON c.id = s.category_id
         WHERE b.company_id = $1
           AND b.status = 'completed'
           AND b.completed_at IS NOT NULL
           AND (b.client_id IS NOT NULL OR b.client_phone IS NOT NULL)
           ${period}
       ),
       per_client AS (
         SELECT group_key,
                MAX(group_name) AS group_name,
                client_key,
                COUNT(*)::int        AS visits,
                MIN(completed_at)    AS first_visit,
                MAX(completed_at)    AS last_visit,
                SUM(price)           AS revenue
         FROM visits
         GROUP BY group_key, client_key
       )
       SELECT group_key,
              MAX(group_name)                                                  AS group_name,
              COUNT(*)::int                                                    AS clients,
              COUNT(*) FILTER (WHERE visits > 1)::int                          AS returned_clients,
              SUM(visits)::int                                                 AS total_visits,
              ROUND(
                COUNT(*) FILTER (WHERE visits > 1)::numeric
                / NULLIF(COUNT(*), 0) * 100, 1
              )::float8                                                        AS return_rate,
              ROUND(AVG(visits)::numeric, 1)::float8                           AS avg_visits,
              -- Средний интервал между визитами: только по вернувшимся, иначе
              -- одноразовые клиенты с нулевым интервалом занижают цифру.
              ROUND(AVG(
                CASE WHEN visits > 1
                  THEN EXTRACT(EPOCH FROM (last_visit - first_visit)) / 86400 / (visits - 1)
                END
              )::numeric, 0)::float8                                           AS avg_days_between,
              COUNT(*) FILTER (
                WHERE last_visit < NOW() - CAST($2 AS interval)
              )::int                                                           AS churned_clients,
              COALESCE(SUM(revenue), 0)::float8                                AS revenue
       FROM per_client
       GROUP BY group_key
       HAVING COUNT(*) > 0
       ORDER BY clients DESC, revenue DESC`,
      params,
    );

    return res.json({
      items: rows,
      meta: { group_by: q.group_by, churn_days: q.churn_days, from: q.from ?? null, to: q.to ?? null },
    });
  } catch (e) { return next(e); }
});

// ===== Правки оплаченных записей (контроль владельца) =====
// Занизить сумму уже закрытой записи — классический способ увести деньги.
// Обычная история изменений это показывает, но её надо открывать по каждой
// записи отдельно; здесь всё за период одним списком.
const suspiciousSchema = z.object({
  from: isoDate().optional(),
  to: isoDate().optional(),
});

router.get('/analytics/suspicious', async (req, res, next) => {
  try {
    const q = suspiciousSchema.parse(req.query);
    const params: unknown[] = [req.auth!.company_id];
    let where = `a.company_id = $1 AND a.action = 'updated_paid'`;
    if (q.from) { params.push(q.from); where += ` AND a.created_at >= $${params.length}::date`; }
    if (q.to) { params.push(q.to); where += ` AND a.created_at < ($${params.length}::date + INTERVAL '1 day')`; }

    const { rows } = await pool.query(
      `SELECT a.id, a.booking_id, a.actor_name, a.actor_role, a.changes, a.created_at,
              b.client_name, b.starts_at,
              b.total_price::float8 AS total_price,
              b.discount_amount::float8 AS discount_amount,
              COALESCE(m.display_name, '') AS master_name
       FROM bookings.booking_audit a
       JOIN bookings.bookings b ON b.id = a.booking_id
       LEFT JOIN salons.masters m ON m.id = b.master_id
       WHERE ${where}
       ORDER BY a.created_at DESC
       LIMIT 200`,
      params,
    );

    // Считаем денежную дельту правки: именно она интересна владельцу.
    const items = rows.map((r) => {
      const ch = r.changes || {};
      const priceFrom = Number(ch.total_price?.from ?? r.total_price);
      const priceTo = Number(ch.total_price?.to ?? r.total_price);
      const discFrom = Number(ch.discount_amount?.from ?? r.discount_amount);
      const discTo = Number(ch.discount_amount?.to ?? r.discount_amount);
      const wasDue = priceFrom - discFrom;
      const nowDue = priceTo - discTo;
      return { ...r, was_due: wasDue, now_due: nowDue, delta: Math.round((nowDue - wasDue) * 100) / 100 };
    });

    const totalDelta = items.reduce((acc, i) => acc + i.delta, 0);
    return res.json({ items, total_delta: Math.round(totalDelta * 100) / 100 });
  } catch (e) { return next(e); }
});

// ===== Reviews list =====
router.get('/reviews', async (req, res, next) => {
  try {
    const companyId = req.auth!.company_id;
    const masterId = req.query.master_id as string | undefined;
    const rating = req.query.rating ? Number(req.query.rating) : undefined;
    const params: unknown[] = [companyId];
    let where = 'company_id = $1';
    if (masterId) { params.push(masterId); where += ` AND master_id = $${params.length}`; }
    if (rating) { params.push(rating); where += ` AND rating = $${params.length}`; }
    const { rows } = await pool.query(
      `SELECT id, booking_id, client_name, master_name, rating, comment,
              reply, replied_at, is_public, created_at
       FROM bookings.reviews WHERE ${where}
       ORDER BY created_at DESC LIMIT 200`,
      params,
    );
    const { rows: stats } = await pool.query(
      `SELECT COUNT(*)::int AS total,
              ROUND(AVG(rating)::numeric, 1)::float8 AS avg_rating,
              COUNT(*) FILTER (WHERE rating = 5)::int AS five_star,
              COUNT(*) FILTER (WHERE rating = 4)::int AS four_star,
              COUNT(*) FILTER (WHERE rating = 3)::int AS three_star,
              COUNT(*) FILTER (WHERE rating <= 2)::int AS low_star
       FROM bookings.reviews WHERE company_id = $1`,
      [companyId],
    );
    return res.json({ items: rows, stats: stats[0] });
  } catch (e) { return next(e); }
});

// ===== Reply to review =====
const replySchema = z.object({ reply: z.string().max(1000) });

router.patch('/reviews/:id/reply', requireRole(['owner', 'admin']), async (req, res, next) => {
  try {
    const input = replySchema.parse(req.body);
    const { rowCount } = await pool.query(
      `UPDATE bookings.reviews
       SET reply = $1, replied_at = NOW()
       WHERE company_id = $2 AND id = $3`,
      [input.reply.trim(), req.auth!.company_id, req.params.id],
    );
    if (!rowCount) return next(new HttpError(404, 'review not found'));
    return res.json({ ok: true });
  } catch (e) { return next(e); }
});

// ===== Get one =====
router.get('/:id', async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT b.id, b.city, b.master_id, b.manager_id, b.client_id, b.client_phone, b.client_name,
              b.starts_at, b.ends_at, b.status, b.notes, b.source,
              b.created_at, b.updated_at, b.canceled_at, b.completed_at, b.cancel_reason,
              b.total_price::float8 AS total_price,
              b.paid_at, b.payment_method, b.color,
              b.discount_pct::float8 AS discount_pct, b.discount_amount::float8 AS discount_amount,
              ${paidTotalSql} AS paid_total,
              COALESCE(
                (SELECT json_agg(json_build_object(
                    'service_id', bs.service_id,
                    'service_name', bs.service_name,
                    'price', bs.price::float8,
                    'duration_minutes', bs.duration_minutes,
                    'manager_id', bs.manager_id
                  ) ORDER BY bs.sort_order)
                  FROM bookings.booking_services bs WHERE bs.booking_id = b.id),
                '[]'::json
              ) AS services
       FROM bookings.bookings b
       WHERE company_id = $1 AND id = $2`,
      [req.auth!.company_id, req.params.id],
    );
    if (!rows[0]) return next(new HttpError(404, 'booking not found'));
    return res.json(rows[0]);
  } catch (e) { return next(e); }
});

// ===== Create (admin/master) =====
const createSchema = z.object({
  city: z.enum(['Москва', 'Каспийск']).nullable().optional(),
  master_id: z.string().uuid(),
  service_ids: z.array(z.string().uuid()).min(1),
  starts_at: z.string().datetime({ offset: true }),
  client_phone: z.string().min(5).optional(),
  client_name: z.string().max(200).optional(),
  client_id: z.string().uuid().optional(),
  notes: z.string().max(2000).optional(),
  manager_id: z.string().uuid().nullable().optional(),
  // Переопределение цены по услугам: администратор договорился с клиентом на
  // другую сумму. Ключ — service_id, значение — цена за позицию.
  price_overrides: z.record(z.string().uuid(), z.number().min(0).max(10_000_000)).optional(),
  // Длительность позиции: администратор укорачивает или удлиняет процедуру
  // под конкретного клиента. Без этого запись занимала бы прайсовое время.
  duration_overrides: z.record(z.string().uuid(), z.number().int().min(5).max(1440)).optional(),
  // Менеджер на позицию: в одной записи разные процедуры могут быть оформлены
  // разными менеджерами. Ключ — service_id, null — «как у записи».
  service_managers: z.record(z.string().uuid(), z.string().uuid().nullable()).optional(),
  // Скидка на всю запись. Пишем в те же поля, что использует «оформить продажу»,
  // — выручка и зарплата уже считают revenue как total_price - discount_amount.
  discount_pct: z.number().min(0).max(100).optional(),
  discount_amount: z.number().min(0).optional(),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
}).refine((d) => d.client_phone || d.client_id, {
  message: 'client_phone or client_id required',
});

router.post('/', requireRole(['owner', 'admin', 'master']), requirePermission('bookings.add'), async (req, res, next) => {
  let client: PoolClient | undefined;
  try {
    const input = createSchema.parse(req.body);
    const companyId = req.auth!.company_id;
    const startsAt = new Date(input.starts_at);
    const isPast = startsAt.getTime() <= Date.now();
    const allowPast = canBackdateBooking(req.auth);
    // Проверяем до findOrCreateClientId: отказ не должен создавать даже клиента.
    if (isPast && !allowPast) {
      throw new HttpError(403, 'Для прошедшего времени нужно право «Добавлять записи задним числом»', 'BACKDATE_PERMISSION_REQUIRED');
    }
    client = await pool.connect();
    await client.query('BEGIN');

    await assertMaster(client, companyId, input.master_id);
    // Мастер может создавать записи только в свой календарь.
    await assertMasterActor(client, companyId, req.auth!.role, req.auth!.sub, input.master_id);
    const baseServices = await loadServiceSnapshots(client, companyId, input.service_ids);
    // Цена позиции: переопределённая администратором либо прайсовая.
    const services = baseServices.map((s) => {
      const price = input.price_overrides?.[s.id];
      const duration = input.duration_overrides?.[s.id];
      return {
        ...s,
        price: price === undefined ? s.price : price,
        duration_minutes: duration === undefined ? s.duration_minutes : duration,
        manager_id: input.service_managers?.[s.id] ?? null,
      };
    });
    const totalDuration = services.reduce((acc, s) => acc + s.duration_minutes, 0);
    const totalPrice = round2(services.reduce((acc, s) => acc + Number(s.price), 0));

    // Скидка: процент имеет приоритет (его вводят чаще), иначе — сумма.
    // Сумму ограничиваем стоимостью — иначе запись уходит в минус и портит выручку.
    const discountPct = input.discount_pct ?? 0;
    const discountAmount = input.discount_pct !== undefined
      ? round2(totalPrice * discountPct / 100)
      : Math.min(round2(input.discount_amount ?? 0), totalPrice);

    // Привязываем запись к карточке клиента (по телефону), чтобы работали
    // лицевой счёт/предоплата, история и аналитика по клиенту.
    const clientId = input.client_id
      ?? await findOrCreateClientId(client, companyId, input.client_phone, input.client_name, 'admin');
    // Нормализуем телефон в записи (см. public.ts) — единый формат с карточкой.
    const normPhone = input.client_phone ? normalizePhone(input.client_phone) : null;

    const endsAt = new Date(startsAt.getTime() + totalDuration * 60_000);

    const city = await assertBookingWithinSchedule(client, companyId, input.master_id, startsAt, endsAt, input.city, { allowPast });
    // Время, занятое мастером под перерыв/обучение, недоступно и админу —
    // иначе смысл блокировки теряется: её же обойдут из журнала.
    await assertNoTimeBlock(client, companyId, input.master_id, startsAt, endsAt);

    const ins = await client.query(
      `INSERT INTO bookings.bookings
         (company_id, master_id, client_id, client_phone, client_name,
          starts_at, ends_at, status, total_price, source, notes, manager_id,
          discount_pct, discount_amount, color, city)
       VALUES ($1,$2,$3,$4,$5,$6,$7,'confirmed',$8,'admin',$9,$10,$11,$12,$13,$14)
       RETURNING *, total_price::float8 AS total_price`,
      [
        companyId, input.master_id,
        clientId,
        normPhone,
        input.client_name ?? null,
        startsAt.toISOString(), endsAt.toISOString(),
        totalPrice,
        input.notes ?? null,
        input.manager_id ?? null,
        discountPct,
        discountAmount,
        input.color ?? null,
        city,
      ],
    );
    const booking = ins.rows[0];

    // Snapshot услуг
    const svcValues: string[] = [];
    const svcParams: unknown[] = [];
    services.forEach((s, i) => {
      const base = i * 6;
      svcValues.push(`($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6})`);
      svcParams.push(booking.id, s.id, s.name, s.price, s.duration_minutes, s.manager_id);
    });
    await client.query(
      `INSERT INTO bookings.booking_services
         (booking_id, service_id, service_name, price, duration_minutes, manager_id)
       VALUES ${svcValues.join(', ')}`,
      svcParams,
    );

    // Outbox event (в той же транзакции — at-least-once)
    await client.query(
      `INSERT INTO bookings.booking_events_outbox (event_type, booking_id, company_id, payload)
       VALUES ('booking.created', $1, $2, $3::jsonb)`,
      [booking.id, companyId, JSON.stringify({
        booking_id: booking.id,
        master_id: input.master_id,
        starts_at: booking.starts_at,
        ends_at: booking.ends_at,
        services: services.map((s) => ({ id: s.id, duration_minutes: s.duration_minutes })),
        source: 'admin',
      })],
    );

    await client.query('COMMIT');

    if (!isPast) setImmediate(() => {
      notifyMasterNewBooking({
        companyId,
        masterId: input.master_id,
        clientName: booking.client_name || 'Клиент',
        services: services.map((s) => s.name).join(', '),
        startsAt: booking.starts_at,
      });
    });

    return res.status(201).json({
      ...booking,
      services: services.map((s) => ({
        service_id: s.id, service_name: s.name,
        price: s.price, duration_minutes: s.duration_minutes,
      })),
    });
  } catch (e: unknown) {
    await client?.query('ROLLBACK');
    if ((e as { code?: string }).code === '23P01') {
      return next(new HttpError(409, 'на это время у мастера уже есть запись', 'SLOT_TAKEN'));
    }
    return next(e);
  } finally {
    client?.release();
  }
});

// ===== Update notes/status =====
const patchSchema = z.object({
  refund_to_balance: z.boolean().optional(),
  city: z.enum(['Москва', 'Каспийск']).nullable().optional(),
  notes: z.string().max(2000).optional(),
  status: z.enum(['pending', 'confirmed']).optional(),
  master_id: z.string().uuid().optional(),
  starts_at: z.string().datetime({ offset: true }).optional(),
  client_phone: z.string().min(5).optional(),
  client_name: z.string().max(200).optional(),
  manager_id: z.string().uuid().nullable().optional(),
  service_ids: z.array(z.string().uuid()).min(1).optional(),
  price_overrides: z.record(z.string().uuid(), z.number().min(0).max(10_000_000)).optional(),
  // Длительность позиции: администратор укорачивает или удлиняет процедуру
  // под конкретного клиента. Без этого запись занимала бы прайсовое время.
  duration_overrides: z.record(z.string().uuid(), z.number().int().min(5).max(1440)).optional(),
  // Менеджер на позицию: в одной записи разные процедуры могут быть оформлены
  // разными менеджерами. Ключ — service_id, null — «как у записи».
  service_managers: z.record(z.string().uuid(), z.string().uuid().nullable()).optional(),
  discount_pct: z.number().min(0).max(100).optional(),
  discount_amount: z.number().min(0).optional(),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).nullable().optional(),
});

router.patch('/:id', requireRole(['owner', 'admin']), async (req, res, next) => {
  const client = await pool.connect();
  try {
    const input = patchSchema.parse(req.body);
    const companyId = req.auth!.company_id;
    await client.query('BEGIN');

    const cur = await client.query(
      `SELECT * , total_price::float8 AS total_price,
              discount_pct::float8 AS discount_pct,
              discount_amount::float8 AS discount_amount
       FROM bookings.bookings
       WHERE company_id = $1 AND id = $2 FOR UPDATE`,
      [companyId, req.params.id],
    );
    const before = cur.rows[0];
    if (!before) { await client.query('ROLLBACK'); return next(new HttpError(404, 'booking not found')); }
    if (before.status === 'completed' && input.status !== undefined) {
      throw new HttpError(409, 'оплаченную запись нельзя открыть повторно — используйте отмену с возвратом на баланс', 'PAID_STATUS_LOCKED');
    }
    if (['canceled', 'no_show'].includes(before.status) && input.status !== undefined) {
      throw new HttpError(409, 'для новой продажи создайте новую запись: отменённую нельзя провести повторно', 'PAID_STATUS_LOCKED');
    }
    // Завершённую запись править разрешаем: в кассе ошибаются, и исправить
    // цену должно быть можно. Но её суммы уже в выручке и зарплате, поэтому
    // каждая такая правка обязательно попадает в историю изменений — иначе
    // расхождение отчётов будет нечем объяснить.
    // Что важно: финансовая операция оплаты остаётся прежней суммы, и после
    // правки касса может разойтись с выручкой. Это осознанный компромисс:
    // альтернатива — запрет правки, который ломает рабочий сценарий.

    const masterId = input.master_id ?? before.master_id;
    const city = input.city === undefined ? before.city ?? null : input.city;
    if (input.master_id) await assertMaster(client, companyId, masterId);

    // Услуги и цены пересобираем целиком, если состав прислали.
    let services: { id: string; name: string; price: number; duration_minutes: number; manager_id: string | null }[] | null = null;
    let totalPrice = Number(before.total_price);
    let totalDuration = Math.round(
      (new Date(before.ends_at).getTime() - new Date(before.starts_at).getTime()) / 60_000,
    );
    const rebuildServices = input.service_ids !== undefined || input.price_overrides !== undefined
      || input.duration_overrides !== undefined || input.service_managers !== undefined;
    const placementInput = input.starts_at !== undefined || input.master_id !== undefined
      || input.city !== undefined || rebuildServices;
    const previous = placementInput ? (await client.query(
      `SELECT service_id AS id, service_name AS name, price::float8 AS price, duration_minutes, manager_id
       FROM bookings.booking_services WHERE booking_id = $1 ORDER BY sort_order, service_name`, [req.params.id])).rows : [];
    if (placementInput) totalDuration = previous.reduce((sum, s) => sum + Number(s.duration_minutes), 0);
    if (rebuildServices) {
      const base = input.service_ids
        ? await loadServiceSnapshots(client, companyId, input.service_ids) : previous;
      services = base.map((s) => {
        const saved = previous.find((p) => p.id === s.id);
        return {
          ...s,
          price: input.price_overrides?.[s.id] ?? saved?.price ?? s.price,
          duration_minutes: input.duration_overrides?.[s.id] ?? saved?.duration_minutes ?? s.duration_minutes,
          manager_id: input.service_managers?.[s.id] === undefined
            ? saved?.manager_id ?? null : input.service_managers[s.id],
        };
      });
      totalPrice = round2(services!.reduce((acc, s) => acc + Number(s.price), 0));
      totalDuration = services!.reduce((acc, s) => acc + s.duration_minutes, 0);
    }

    const startsAt = input.starts_at ? new Date(input.starts_at) : new Date(before.starts_at);
    const endsAt = new Date(startsAt.getTime() + totalDuration * 60_000);

    // Время или мастер изменились — проверяем, что слот свободен.
    const placementChanged = masterId !== before.master_id || city !== (before.city ?? null)
      || startsAt.getTime() !== new Date(before.starts_at).getTime()
      || endsAt.getTime() !== new Date(before.ends_at).getTime();
    if (placementChanged) {
      await assertMaster(client, companyId, masterId);
      await assertBookingWithinSchedule(client, companyId, masterId, startsAt, endsAt, city);
      await assertNoTimeBlock(client, companyId, masterId, startsAt, endsAt);
      // EXCLUDE защищает только активные строки; completed при переносе
      // также не должен оказаться поверх другой активной записи.
      const busy = await client.query(
        `SELECT 1 FROM bookings.bookings WHERE company_id = $1 AND master_id = $2
           AND status IN ('pending','confirmed') AND id <> $5::uuid
           AND starts_at < $4::timestamptz AND ends_at > $3::timestamptz LIMIT 1`,
        [companyId, masterId, startsAt.toISOString(), endsAt.toISOString(), req.params.id]);
      if (busy.rows.length) throw new HttpError(409, 'на это время у мастера уже есть запись', 'TIME_TAKEN');
    }

    const discountPct = input.discount_pct ?? (input.discount_amount !== undefined ? 0 : Number(before.discount_pct ?? 0));
    const discountAmount = input.discount_pct !== undefined
      ? round2(totalPrice * discountPct / 100)
      : Math.min(round2(input.discount_amount ?? Number(before.discount_amount ?? 0)), totalPrice);

    let refundedToBalance = 0;
    const oldDue = round2(Number(before.total_price) - Number(before.discount_amount ?? 0));
    const newDue = round2(totalPrice - discountAmount);
    const payrollInputsChanged = masterId !== before.master_id
      || (input.manager_id !== undefined && input.manager_id !== before.manager_id)
      || (services !== null && (services.length !== previous.length || services.some((s) => {
        const p = previous.find((item) => item.id === s.id);
        return !p || Number(p.price) !== Number(s.price) || (p.manager_id ?? null) !== s.manager_id;
      })));
    if (before.status === 'completed' && (oldDue !== newDue || payrollInputsChanged)) {
      if (oldDue !== newDue && input.refund_to_balance !== true) {
        throw new HttpError(409, 'изменение оплаченной суммы требует явного возврата переплаты на баланс', 'PAID_NEEDS_REFUND');
      }
      // Тот же claim, которым пользуется salary-worker: ждём его транзакцию
      // до проверки начислений. Временный свой claim удаляем перед COMMIT,
      // чтобы зарплата позже посчиталась уже по исправленной цене.
      const claim = await client.query(
        `INSERT INTO salary.booking_accrued (company_id, booking_id) VALUES ($1, $2)
         ON CONFLICT (booking_id) DO NOTHING RETURNING booking_id`, [companyId, req.params.id]);
      await client.query(
        `SELECT 1 FROM salary.booking_accrued WHERE company_id = $1 AND booking_id = $2 FOR UPDATE`, [companyId, req.params.id]);
      const accruals = await client.query(
        `SELECT 1 FROM salary.accruals WHERE company_id = $1 AND source_booking_id = $2 LIMIT 1`,
        [companyId, req.params.id]);
      if ((oldDue !== newDue && (Number(before.bonus_spend ?? 0) !== 0 || Number(before.bonus_accrual ?? 0) !== 0)) || accruals.rows.length) {
        throw new HttpError(409, 'начислены бонусы или зарплата — отмените продажу с возвратом и создайте новую запись', 'PAID_ADJUSTMENT_UNSUPPORTED');
      }
      if (oldDue !== newDue) refundedToBalance = await refundBookingToBalance(
        client, companyId, req.params.id, before.client_id, req.auth!.sub, newDue);
      if (claim.rows.length) await client.query(
        `DELETE FROM salary.booking_accrued WHERE company_id = $1 AND booking_id = $2`, [companyId, req.params.id]);
    }

    const upd = await client.query(
      `UPDATE bookings.bookings SET
         notes           = COALESCE($3, notes),
         status          = COALESCE($4, status),
         master_id       = $5,
         starts_at       = $6,
         ends_at         = $7,
         client_phone    = COALESCE($8, client_phone),
         client_name     = COALESCE($9, client_name),
         manager_id      = CASE WHEN $10::boolean THEN $11::uuid ELSE manager_id END,
         total_price     = $12,
         discount_pct    = $13,
         discount_amount = $14,
         color           = CASE WHEN $15::boolean THEN $16::text ELSE color END,
         city            = $17::text,
         updated_at      = NOW()
       WHERE company_id = $1 AND id = $2
       RETURNING *, total_price::float8 AS total_price`,
      [
        companyId, req.params.id,
        input.notes ?? null,
        input.status ?? null,
        masterId,
        startsAt.toISOString(),
        endsAt.toISOString(),
        input.client_phone ? normalizePhone(input.client_phone) : null,
        input.client_name ?? null,
        input.manager_id !== undefined,
        input.manager_id ?? null,
        totalPrice,
        discountPct,
        discountAmount,
        input.color !== undefined,
        input.color ?? null,
        city,
      ],
    );

    // Прежний состав фиксируем до замены — иначе сравнивать будет не с чем.
    const serviceAuditSnapshot = (items: { id: string; name: string; price: number; duration_minutes: number; manager_id?: string | null }[]) =>
      JSON.stringify(items.map((s) => ({ service_id: s.id, name: s.name, price: Number(s.price),
        duration_minutes: Number(s.duration_minutes), manager_id: s.manager_id ?? null }))
        .sort((a, b) => a.service_id.localeCompare(b.service_id)));
    let servicesBefore = '';
    if (services) {
      servicesBefore = serviceAuditSnapshot(previous);
      await client.query(`DELETE FROM bookings.booking_services WHERE booking_id = $1`, [req.params.id]);
      const vals: string[] = [];
      const params: unknown[] = [];
      services.forEach((s, i) => {
        const b = i * 6;
        vals.push(`($${b + 1}, $${b + 2}, $${b + 3}, $${b + 4}, $${b + 5}, $${b + 6})`);
        params.push(req.params.id, s.id, s.name, s.price, s.duration_minutes, s.manager_id);
      });
      await client.query(
        `INSERT INTO bookings.booking_services
           (booking_id, service_id, service_name, price, duration_minutes, manager_id)
         VALUES ${vals.join(', ')}`,
        params,
      );
    }

    const after = upd.rows[0];
    const changes = diffFields(before, after, [
      'notes', 'status', 'master_id', 'starts_at', 'ends_at', 'city',
      'client_phone', 'client_name', 'manager_id',
      'total_price', 'discount_pct', 'discount_amount',
    ]);
    // Состав услуг сравниваем с прежним: PATCH присылает service_ids при
    // любом сохранении, и без сравнения история заполнялась бы строкой
    // «услуги: — → …» даже когда услуги не трогали.
    if (services) {
      const after2 = serviceAuditSnapshot(services);
      if (servicesBefore !== after2) changes.services = { from: servicesBefore || '—', to: after2 };
    }
    if (Object.keys(changes).length) {
      // Правка оплаченной записи — отдельное действие: она меняет выручку и
      // зарплату задним числом, и владелец должен видеть такие случаи списком.
      await logBookingChange(
        client, companyId, req.params.id,
        { sub: req.auth!.sub, role: req.auth!.role },
        before.status === 'completed' ? 'updated_paid' : 'updated', changes,
      );
    }

    await client.query('COMMIT');
    return res.json({ ...after, refunded_to_balance: refundedToBalance });
  } catch (e: unknown) {
    await client.query('ROLLBACK').catch(() => { /* соединение уже мертво */ });
    if (typeof e === 'object' && e !== null && (e as { code?: string }).code === '23P01') {
      return next(new HttpError(409, 'на это время у мастера уже есть запись', 'TIME_TAKEN'));
    }
    return next(e);
  } finally {
    client.release();
  }
});

// ===== История изменений записи =====
router.get('/:id/history', async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT id, actor_id, actor_name, actor_role, action, changes, created_at
       FROM bookings.booking_audit
       WHERE company_id = $1 AND booking_id = $2
       ORDER BY created_at DESC
       LIMIT 100`,
      [req.auth!.company_id, req.params.id],
    );
    return res.json({ items: rows });
  } catch (e) { return next(e); }
});

// ===== Cancel =====
const cancelSchema = z.object({
  cancel_reason: z.string().max(500).optional(),
  // no_show=true — клиент не пришёл: статус no_show вместо canceled.
  // На зарплату/выручку не влияет (учитывается только status='completed'),
  // но нужно для статистики (no-show rate).
  no_show: z.boolean().optional(),
  // Отмена уже оплаченной записи (status='completed'). Требует явного
  // подтверждения от интерфейса: операция возвращает деньги из кассы,
  // снимает начисленную зарплату и откатывает бонусы/баланс клиента.
  // Без флага оплаченная запись по-прежнему не отменяется — чтобы случайный
  // клик по «Отменить» не увёл выручку.
  refund: z.boolean().optional(),
  refund_to_balance: z.boolean().optional(),
});

router.post('/:id/cancel', requireRole(['owner', 'admin', 'master']), async (req, res, next) => {
  const client = await pool.connect();
  try {
    const input = cancelSchema.parse(req.body ?? {});
    const newStatus = input.no_show ? 'no_show' : 'canceled';
    await client.query('BEGIN');
    // Мастер может отменять только свои записи.
    if (req.auth!.role === 'master') {
      const b = await client.query(
        `SELECT master_id FROM bookings.bookings WHERE company_id = $1 AND id = $2 FOR UPDATE`,
        [req.auth!.company_id, req.params.id],
      );
      if (!b.rows[0]) { await client.query('ROLLBACK'); return next(new HttpError(404, 'booking not found')); }
      await assertMasterActor(client, req.auth!.company_id, req.auth!.role, req.auth!.sub, b.rows[0].master_id);
    }

    // Текущее состояние: от него зависит, обычная это отмена или возврат.
    const cur = await client.query(
      `SELECT id, client_id, master_id, status, bonus_spend::float8 AS bonus_spend,
              bonus_accrual::float8 AS bonus_accrual
       FROM bookings.bookings
       WHERE company_id = $1 AND id = $2 FOR UPDATE`,
      [req.auth!.company_id, req.params.id],
    );
    if (!cur.rows[0]) {
      await client.query('ROLLBACK');
      return next(new HttpError(404, 'booking not found'));
    }
    const bk0 = cur.rows[0];
    const CANCELLABLE = ['pending', 'confirmed'];
    const isPaid = bk0.status === 'completed';

    // Оплаченную запись отменяем только по явному требованию: сначала
    // интерфейс обязан предупредить про возврат денег и снятие зарплаты.
    if (!isPaid && !CANCELLABLE.includes(bk0.status)) {
      await client.query('ROLLBACK');
      return next(new HttpError(404, 'booking not found or not cancellable'));
    }
    if (isPaid && input.refund_to_balance !== true) {
      await client.query('ROLLBACK');
      return next(new HttpError(409,
        'запись оплачена: явно выберите возврат на баланс клиента (refund_to_balance=true)', 'PAID_NEEDS_REFUND'));
    }
    // Возврат — деньги, а не расписание: мастеру его не доверяем.
    if (isPaid && req.auth!.role === 'master') {
      await client.query('ROLLBACK');
      return next(new HttpError(403, 'возврат по оплаченной записи оформляет администратор', 'FORBIDDEN'));
    }

    if (isPaid && input.no_show) throw new HttpError(400, 'возврат продажи оформляется отменой, не неявкой', 'INVALID_REFUND_MODE');
    if (isPaid) {
      await refundCompletedBooking(client, req, bk0);
    }

    const upd = await client.query(
      `UPDATE bookings.bookings
       SET status = $4, canceled_at = NOW(), cancel_reason = $3
       WHERE company_id = $1 AND id = $2
       RETURNING *, total_price::float8 AS total_price`,
      [req.auth!.company_id, req.params.id, input.cancel_reason ?? null, newStatus],
    );
    if (!upd.rows[0]) {
      await client.query('ROLLBACK');
      return next(new HttpError(404, 'booking not found or not cancellable'));
    }
    await client.query(
      `INSERT INTO bookings.booking_events_outbox (event_type, booking_id, company_id, payload)
       VALUES ($4, $1, $2, $3::jsonb)`,
      [upd.rows[0].id, req.auth!.company_id, JSON.stringify({
        booking_id: upd.rows[0].id,
        canceled_by: req.auth!.sub,
        cancel_reason: input.cancel_reason ?? null,
        no_show: !!input.no_show,
        refunded: isPaid,
        refund_to_balance: isPaid,
      }), input.no_show ? 'booking.no_show' : 'booking.canceled'],
    );
    await client.query('COMMIT');
    return res.json({ ...upd.rows[0], refunded: isPaid, refund_to_balance: isPaid });
  } catch (e) {
    await client.query('ROLLBACK');
    return next(e);
  } finally {
    client.release();
  }
});

// Полный откат оплаченной записи: касса, зарплата, бонусы, лицевой счёт.
//
// Порядок обратный продаже и внутри той же транзакции, что и смена статуса:
// частичный возврат хуже отказа — деньги вернулись бы, а запись осталась
// проведённой. Единственное внешнее плечо (касса) идёт по HTTP, и его отказ
// рвёт всю операцию через throw: откатится и статус.
async function refundCompletedBooking(
  client: PoolClient,
  req: ExpressRequest,
  bk: { id: string; client_id: string | null; bonus_spend: number; bonus_accrual: number },
): Promise<void> {
  const companyId = req.auth!.company_id;
  // Деньги остаются в кассе: зачисление на баланс не создаёт внешнего расхода.
  // Маркер сериализует отмену с salary-worker: устаревшая пачка не должна
  // начислить зарплату заново после того, как мы её сторнировали.
  await client.query(
    `INSERT INTO salary.booking_accrued (company_id, booking_id)
     VALUES ($1, $2) ON CONFLICT (booking_id) DO NOTHING`, [companyId, bk.id]);
  await client.query(
    `SELECT 1 FROM salary.booking_accrued WHERE company_id = $1 AND booking_id = $2 FOR UPDATE`, [companyId, bk.id]);
  await refundBookingToBalance(client, companyId, bk.id, bk.client_id, req.auth!.sub);

  // 2. Зарплата. Мгновенные начисления по этой записи сторнируем встречной
  // строкой с минусом, а не удалением: расчёт за период суммирует accruals,
  // и уже выплаченное начисление удалять задним числом нельзя. Снимаем и
  // отметку booking_accrued — иначе повторное оформление записи не начислит
  // ничего (ON CONFLICT DO NOTHING посчитает её уже обработанной).
  await client.query(
    `INSERT INTO salary.accruals
       (company_id, master_id, amount, source_kind, source, period_from, period_to, note)
     SELECT company_id, master_id, -amount, 'auto_calc', 'booking_refund',
            period_from, period_to, 'Сторно: запись отменена с возвратом'
       FROM salary.accruals
      WHERE company_id = $1 AND source_booking_id = $2
        AND source IN ('booking_executor', 'booking_manager')`,
    [companyId, bk.id],
  );
  await client.query(
    `UPDATE salary.booking_accrued SET accrued_total = 0 WHERE company_id = $1 AND booking_id = $2`,
    [companyId, bk.id]);

  // 3. Бонусы клиента: возвращаем списанные, снимаем начисленные за визит.
  if (bk.client_id && ((bk.bonus_spend || 0) > 0 || (bk.bonus_accrual || 0) > 0)) {
    const bonusUpdated = await client.query(
      `UPDATE clients.clients
          SET bonus_balance = bonus_balance + $1 - $2, updated_at = NOW()
        WHERE company_id = $3 AND id = $4 AND bonus_balance + $1 - $2 >= 0`,
      [bk.bonus_spend || 0, bk.bonus_accrual || 0, companyId, bk.client_id],
    );
    if (!bonusUpdated.rowCount) throw new HttpError(409,
      'начисленные бонусы уже потрачены — согласуйте отдельную корректировку бонусов', 'BONUS_ROLLBACK_REQUIRED');
    // Журнал: 'adjust' — единственный вид, подходящий под возврат
    // (check-ограничение знает только spend/accrual/adjust). booking_id не
    // ставим: уникальный индекс (booking_id, kind) уже занят исходными
    // списанием и начислением этой же записи.
    await client.query(
      `INSERT INTO clients.bonus_operations
         (company_id, client_id, kind, amount, booking_id, note, created_by)
       VALUES ($1, $2, 'adjust', $3, NULL, $4, $5)`,
      [companyId, bk.client_id, (bk.bonus_spend || 0) - (bk.bonus_accrual || 0),
       `Возврат бонусов: запись ${bk.id.slice(0, 8)} отменена`, req.auth!.sub],
    );
  }

  // Сбрасываем платёжные поля самой записи: отменённая запись не должна
  // выглядеть оплаченной ни в карточке, ни в выгрузках.
  await client.query(
    `UPDATE bookings.bookings
        SET paid_at = NULL, payment_method = NULL, bonus_spend = 0, bonus_accrual = 0
      WHERE company_id = $1 AND id = $2`,
    [companyId, bk.id]);
}

// ===== Complete (оформить продажу) =====
const paymentPartSchema = z.object({
  method: z.enum(['cash', 'card', 'online', 'balance', 'certificate']),
  amount: z.number().positive(),
});

const completeSchema = z.object({
  payment_method: z.enum(['cash', 'card', 'online', 'balance']).default('cash'),
  // Составная оплата: часть картой, часть наличными, часть сертификатом или
  // с лицевого счёта. Если не передана — работает одиночный payment_method.
  payments: z.array(paymentPartSchema).min(1).max(6).optional(),
  // Не .default(0): скидку могли задать ещё при создании записи, и молчаливый
  // ноль от клиента её бы обнулил. Пустое значение → берём сохранённую в записи.
  discount_pct: z.number().min(0).max(100).optional(),
  promo_code: z.string().optional(),
  certificate_id: z.string().uuid().optional(),
  coupon_id: z.string().uuid().optional(),
  bonus_spend: z.number().min(0).default(0),
  // bonus_accrual больше не принимается от клиента — начисление считает сервер
  // по настройкам бонусной программы (см. ниже). Поле игнорируется, если прислано.
});

const round2 = (n: number) => Math.round(n * 100) / 100;

router.post('/:id/payment-certificate', requireBookingPayment, async (req, res, next) => {
  const client = await pool.connect();
  try {
    const { code } = z.object({code:z.string().trim().min(1).max(64)}).parse(req.body);
    const b = (await client.query(`SELECT master_id,status FROM bookings.bookings
      WHERE company_id=$1 AND id=$2`,[req.auth!.company_id,req.params.id])).rows[0];
    if (!b || !['pending','confirmed'].includes(b.status)) throw new HttpError(404,'запись не найдена или закрыта');
    await assertMasterActor(client,req.auth!.company_id,req.auth!.role,req.auth!.sub,b.master_id);
    const cert=(await client.query(`SELECT id,code,balance::float8 AS balance,status,expires_at
      FROM finance.gift_certificates WHERE company_id=$1 AND code=$2`,[req.auth!.company_id,code.toUpperCase()])).rows[0];
    if (!cert) throw new HttpError(404,'сертификат не найден','CERTIFICATE_NOT_FOUND');
    if(cert.status!=='active'||(cert.expires_at&&new Date(cert.expires_at)<new Date()))
      throw new HttpError(409,'сертификат недействителен','INVALID_CERTIFICATE_STATUS');
    return res.json(cert);
  } catch(e) { return next(e); } finally { client.release(); }
});

router.post('/:id/complete', requireBookingPayment, async (req, res, next) => {
  const client = await pool.connect();
  try {
    const input = completeSchema.parse(req.body ?? {});
    await client.query('BEGIN');

    // Блокируем запись и берём текущие значения до апдейта.
    const cur = await client.query(
      `SELECT id, client_id, client_phone, master_id, status, total_price::float8 AS total_price,
              discount_pct::float8 AS discount_pct, discount_amount::float8 AS discount_amount
       FROM bookings.bookings
       WHERE company_id = $1 AND id = $2 FOR UPDATE`,
      [req.auth!.company_id, req.params.id],
    );
    if (!cur.rows[0] || !['confirmed', 'pending'].includes(cur.rows[0].status)) {
      await client.query('ROLLBACK');
      // Текст по-русски: он доходит до администратора в окне оплаты как есть.
      const msg = cur.rows[0]?.status === 'completed'
        ? 'запись уже оплачена — чтобы изменить оплату, отмените её с возвратом'
        : cur.rows[0]
          ? 'запись отменена — оформить продажу нельзя'
          : 'запись не найдена';
      return next(new HttpError(409, msg, 'NOT_COMPLETABLE'));
    }
    const bk0 = cur.rows[0];
    // Мастер может завершать/списывать только по своим записям.
    await assertMasterActor(client, req.auth!.company_id, req.auth!.role, req.auth!.sub, bk0.master_id);

    const oldPayments = await client.query(`SELECT id FROM bookings.booking_payments
      WHERE company_id=$1 AND booking_id=$2`,[req.auth!.company_id,req.params.id]);
    if(oldPayments.rows.length)throw new HttpError(409,'по записи уже есть платежи; требуется сверка','PAYMENT_RECEIPT_CONFLICT');

    let promoId: string | null = null;
    let discountPct = input.discount_pct ?? bk0.discount_pct ?? 0;
    if (input.promo_code) {
      const today = new Date().toISOString().slice(0, 10);
      const pr = await client.query(
        `SELECT id, discount_pct::float8 FROM bookings.promotions
         WHERE company_id = $1 AND code = $2 AND is_active = TRUE
           AND (valid_from IS NULL OR valid_from <= $3)
           AND (valid_to   IS NULL OR valid_to   >= $3)
           AND (max_uses   IS NULL OR used_count < max_uses)
         FOR UPDATE`,
        [req.auth!.company_id, input.promo_code.toUpperCase(), today],
      );
      if (pr.rows[0]) {
        promoId = pr.rows[0].id;
        discountPct = Math.max(discountPct, pr.rows[0].discount_pct);
        await client.query(
          `UPDATE bookings.promotions SET used_count = used_count + 1 WHERE id = $1`,
          [promoId],
        );
      }
    }

    // Сумма скидки сохранена вместе с записью: повторный расчёт только из
    // процента терял абсолютные скидки в момент проведения продажи.
    const discountAmount = input.discount_pct !== undefined
      ? round2(bk0.total_price * discountPct / 100)
      : Math.min(bk0.total_price, Math.max(Number(bk0.discount_amount ?? 0),
        promoId ? round2(bk0.total_price * discountPct / 100) : 0));
    const checkAmount = round2(bk0.total_price - discountAmount); // сумма к оплате до бонусов

    // ── Бонусная программа ──────────────────────────────────────────────
    // Настройки: settings_jsonb->'bonus' = { enabled, accrual_rate, max_spend_pct }
    const bonusCfgRes = await client.query(
      `SELECT settings_jsonb->'bonus' AS bonus FROM salons.company_profile WHERE company_id = $1`,
      [req.auth!.company_id],
    );
    const bonusCfg = bonusCfgRes.rows[0]?.bonus ?? {};
    const bonusEnabled = bonusCfg.enabled !== false; // по умолчанию включена
    const maxSpendPct = Math.min(100, Math.max(0, Number(bonusCfg.max_spend_pct ?? 100)));
    const accrualRate = Math.max(0, Number(bonusCfg.accrual_rate ?? 0));

    let bonusSpend = round2(Math.max(0, input.bonus_spend));
    let clientBonusBalance = 0;
    if (bk0.client_id) {
      const cb = await client.query(
        `SELECT bonus_balance::float8 AS bb FROM clients.clients
         WHERE company_id = $1 AND id = $2 FOR UPDATE`,
        [req.auth!.company_id, bk0.client_id],
      );
      clientBonusBalance = cb.rows[0]?.bb ?? 0;
    }

    // Валидация списания бонусов (иначе — 400, чтобы не скрывать ошибки клиента).
    if (bonusSpend > 0) {
      if (!bonusEnabled) {
        await client.query('ROLLBACK');
        return next(new HttpError(400, 'бонусная программа отключена', 'BONUS_DISABLED'));
      }
      if (!bk0.client_id) {
        await client.query('ROLLBACK');
        return next(new HttpError(400, 'нет привязанного клиента для списания бонусов', 'NO_CLIENT'));
      }
      if (bonusSpend > clientBonusBalance) {
        await client.query('ROLLBACK');
        return next(new HttpError(400, 'недостаточно бонусов на счёте клиента', 'INSUFFICIENT_BONUS'));
      }
      if (bonusSpend > checkAmount) {
        await client.query('ROLLBACK');
        return next(new HttpError(400, 'списываемых бонусов больше суммы чека', 'BONUS_OVER_CHECK'));
      }
      const maxByPct = round2(checkAmount * maxSpendPct / 100);
      if (bonusSpend > maxByPct) {
        await client.query('ROLLBACK');
        return next(new HttpError(400, `бонусами можно оплатить не более ${maxSpendPct}% чека`, 'BONUS_LIMIT'));
      }
    }

    const paidAmount = round2(Math.max(0, checkAmount - bonusSpend));
    // Начисление считает сервер: accrual_rate % от фактически оплаченной суммы.
    const bonusAccrual =
      bonusEnabled && bk0.client_id && accrualRate > 0 ? round2(paidAmount * accrualRate / 100) : 0;

    // ── Части оплаты ────────────────────────────────────────────────────
    // Сумма частей обязана сходиться с суммой к оплате копейка в копейку:
    // «принято меньше, чем чек» — это долг, а долгов в закрытой продаже нет.
    const parts = (input.payments && input.payments.length
      ? input.payments
      : [{ method: input.payment_method, amount: paidAmount }])
      .map((pp) => ({ method: pp.method, amount: round2(pp.amount) }))
      .filter((pp) => pp.amount > 0);
    const partsSum = round2(parts.reduce((acc, pp) => acc + pp.amount, 0));
    if (Math.round(partsSum * 100) !== Math.round(paidAmount * 100)) {
      await client.query('ROLLBACK');
      return next(new HttpError(400,
        `сумма частей оплаты (${partsSum}) не равна сумме к оплате (${paidAmount})`, 'SPLIT_MISMATCH'));
    }
    // Одна часть — её метод; несколько — 'split', состав в booking_payments.
    const effectiveMethod = parts.length === 1 ? parts[0].method : 'split';

    const upd = await client.query(
      `UPDATE bookings.bookings
       SET status = 'completed', completed_at = NOW(),
           -- Признак оплаты для второй галочки в журнале.
           paid_at = NOW(),
           payment_method = $3,
           discount_pct = $4,
           discount_amount = $5,
           promo_id = $6,
           promo_code = $7,
           bonus_spend   = $8,
           bonus_accrual = $9
       WHERE company_id = $1 AND id = $2 AND status IN ('confirmed', 'pending')
       RETURNING *,
         total_price::float8 AS total_price,
         discount_amount::float8 AS discount_amount,
         bonus_spend::float8   AS bonus_spend,
         bonus_accrual::float8 AS bonus_accrual,
         GREATEST(total_price - discount_amount - bonus_spend, 0)::float8 AS paid_amount`,
      [
        req.auth!.company_id, req.params.id, effectiveMethod, discountPct,
        discountAmount, promoId, input.promo_code?.toUpperCase() ?? null,
        bonusSpend, bonusAccrual,
      ],
    );
    if (!upd.rows[0]) {
      await client.query('ROLLBACK');
      return next(new HttpError(404, 'booking not found or not completable'));
    }

    // ── Детали оплаты и приход в кассу по частям ────────────────────────
    // Наличные → счёт «Наличные», карта и QR/онлайн → «Безналичные».
    // «С баланса» прихода не создаёт (деньги пришли при пополнении счёта),
    // сертификат — тоже: его продажа проводится отдельно, здесь только
    // погашение. Идемпотентный ключ включает метод, чтобы части одной
    // продажи не конфликтовали между собой.
    for (const pp of parts) {
      await client.query(
        `INSERT INTO bookings.booking_payments (company_id, booking_id, method, amount)
         VALUES ($1, $2, $3, $4)`,
        [req.auth!.company_id, req.params.id, pp.method, pp.amount],
      );
    }

    await collectBookingPayment(client, req.auth!.company_id, req.auth!.sub, req.params.id, parts, paidAmount);
    await redeemBookingCertificate(client, req.auth!.company_id, req.auth!.sub, req.params.id,
      input.certificate_id, round2(parts.filter((p) => p.method === 'certificate').reduce((s,p) => s+p.amount,0)));
    if (input.coupon_id) {
      const coupon = (await client.query(`SELECT id,promo_id,status,client_id,client_phone FROM bookings.promo_coupons
        WHERE company_id=$1 AND id=$2 FOR UPDATE`, [req.auth!.company_id,input.coupon_id])).rows[0];
      if (!coupon || coupon.status === 'used' || !promoId || coupon.promo_id !== promoId
        || (coupon.client_id && coupon.client_id !== bk0.client_id)
        || (!coupon.client_id && coupon.client_phone && normalizePhone(coupon.client_phone) !== normalizePhone(bk0.client_phone))) {
        throw new HttpError(409,'купон не подходит к этой записи или уже использован','INVALID_COUPON');
      }
      await client.query(`UPDATE bookings.promo_coupons SET status='used',used_at=NOW() WHERE company_id=$1 AND id=$2`,
        [req.auth!.company_id,input.coupon_id]);
    }

    // Двигаем бонусный счёт клиента атомарно в той же транзакции + журнал.
    if (bk0.client_id && (bonusSpend > 0 || bonusAccrual > 0)) {
      await client.query(
        `UPDATE clients.clients
         SET bonus_balance = bonus_balance - $1 + $2, updated_at = NOW()
         WHERE company_id = $3 AND id = $4`,
        [bonusSpend, bonusAccrual, req.auth!.company_id, bk0.client_id],
      );
      if (bonusSpend > 0) {
        await client.query(
          `INSERT INTO clients.bonus_operations (company_id, client_id, kind, amount, booking_id, note, created_by)
           VALUES ($1, $2, 'spend', $3, $4, 'Списание бонусов при оформлении', $5)
           ON CONFLICT (booking_id, kind) WHERE booking_id IS NOT NULL DO NOTHING`,
          [req.auth!.company_id, bk0.client_id, bonusSpend, bk0.id, req.auth!.sub],
        );
      }
      if (bonusAccrual > 0) {
        await client.query(
          `INSERT INTO clients.bonus_operations (company_id, client_id, kind, amount, booking_id, note, created_by)
           VALUES ($1, $2, 'accrual', $3, $4, 'Начисление бонусов за визит', $5)
           ON CONFLICT (booking_id, kind) WHERE booking_id IS NOT NULL DO NOTHING`,
          [req.auth!.company_id, bk0.client_id, bonusAccrual, bk0.id, req.auth!.sub],
        );
      }
    }

    // Оплата с лицевого счёта клиента: списываем balance-часть оплаты.
    const balancePart = round2(parts.filter((pp) => pp.method === 'balance')
      .reduce((acc, pp) => acc + pp.amount, 0));
    if (balancePart > 0) {
      const bk = upd.rows[0];
      const paid = balancePart;
      if (!bk.client_id) {
        await client.query('ROLLBACK');
        return next(new HttpError(400, 'нет привязанного клиента для оплаты с баланса', 'NO_CLIENT'));
      }
      const bal = await client.query(
        `SELECT balance::float8 AS balance FROM clients.clients
         WHERE company_id = $1 AND id = $2 FOR UPDATE`,
        [req.auth!.company_id, bk.client_id],
      );
      if (!bal.rows[0]) {
        await client.query('ROLLBACK');
        return next(new HttpError(400, 'клиент не найден', 'NO_CLIENT'));
      }
      if (bal.rows[0].balance < paid) {
        await client.query('ROLLBACK');
        return next(new HttpError(400, 'недостаточно средств на лицевом счёте', 'INSUFFICIENT_BALANCE'));
      }
      await client.query(
        `UPDATE clients.clients SET balance = balance - $1, updated_at = NOW()
         WHERE company_id = $2 AND id = $3`,
        [paid, req.auth!.company_id, bk.client_id],
      );
      await client.query(
        `INSERT INTO clients.balance_operations
           (company_id, client_id, kind, amount, booking_id, note, created_by)
         VALUES ($1, $2, 'charge', $3, $4, $5, $6)`,
        [req.auth!.company_id, bk.client_id, paid, bk.id, 'Оплата услуги с лицевого счёта', req.auth!.sub],
      );
    }

    await client.query(
      `INSERT INTO bookings.booking_events_outbox (event_type, booking_id, company_id, payload)
       VALUES ('booking.completed', $1, $2, $3::jsonb)`,
      [upd.rows[0].id, req.auth!.company_id, JSON.stringify({
        booking_id: upd.rows[0].id,
        completed_by: req.auth!.sub,
        payment_method: effectiveMethod,
        discount_pct: discountPct,
        promo_code: input.promo_code ?? null,
      })],
    );
    await client.query('COMMIT');
    const booking = upd.rows[0];
    // Fire-and-forget review request via WA + email
    setImmediate(async () => {
      try {
        const [settingsRow, masterRow, clientRow] = await Promise.all([
          pool.query(`SELECT settings_jsonb FROM salons.company_profile WHERE company_id = $1`, [booking.company_id]),
          pool.query(`SELECT display_name FROM salons.masters WHERE id = $1`, [booking.master_id]),
          booking.client_id
            ? pool.query(`SELECT email::text AS email FROM clients.clients WHERE id = $1`, [booking.client_id])
            : Promise.resolve({ rows: [] }),
        ]);
        const notif = settingsRow.rows[0]?.settings_jsonb?.notifications ?? {};
        const masterName = masterRow.rows[0]?.display_name || 'мастер';
        const clientEmail = clientRow.rows[0]?.email || null;

        if (notif.wa_reminder && booking.client_phone) {
          try {
            const reviewUrl = `${config.FRONTEND_URL}/review.html?b=${booking.id}`;
            await fetch(`${config.WHATSAPP_SERVICE_URL}/api/whatsapp/send`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                phone: booking.client_phone,
                message: `Спасибо за визит! Будем рады вашему отзыву: ${reviewUrl}`,
              }),
            });
          } catch { /* ignore */ }
        }
        if (notif.email_reminder && clientEmail) {
          try {
            const { subject, html } = buildReviewEmail({
              clientName: booking.client_name || 'клиент',
              masterName,
              bookingId: booking.id,
              frontendUrl: config.FRONTEND_URL,
            });
            await sendMail({ to: clientEmail, subject, html });
          } catch { /* ignore */ }
        }
      } catch { /* ignore */ }
    });
    return res.json(booking);
  } catch (e) {
    await client.query('ROLLBACK');
    return next(e);
  } finally {
    client.release();
  }
});

// ===== Mark no_show =====
// Согласовано с /cancel: тот же набор полей (canceled_at) и outbox-событие
// booking.no_show — чтобы не расходились данные и события для одного состояния.
router.post('/:id/no-show', requireRole(['owner', 'admin']), async (req, res, next) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `UPDATE bookings.bookings
       SET status = 'no_show', canceled_at = NOW()
       WHERE company_id = $1 AND id = $2 AND status IN ('confirmed', 'pending')
       RETURNING *, total_price::float8 AS total_price`,
      [req.auth!.company_id, req.params.id],
    );
    if (!rows[0]) {
      await client.query('ROLLBACK');
      return next(new HttpError(404, 'booking not found'));
    }
    await client.query(
      `INSERT INTO bookings.booking_events_outbox (event_type, booking_id, company_id, payload)
       VALUES ('booking.no_show', $1, $2, $3::jsonb)`,
      [rows[0].id, req.auth!.company_id, JSON.stringify({
        booking_id: rows[0].id,
        marked_by: req.auth!.sub,
        no_show: true,
      })],
    );
    await client.query('COMMIT');
    return res.json(rows[0]);
  } catch (e) {
    await client.query('ROLLBACK');
    return next(e);
  } finally {
    client.release();
  }
});

export default router;
