import { z } from 'zod';
import { pool } from '../db';

const pageSize = 50;
const date = z.string().date().refine(value => !value.startsWith('0000-'));
const params = z.object({
  from: date,
  to: date,
  page: z.string().regex(/^[1-9]\d*$/).default('1').transform(Number)
    .refine(page => Number.isSafeInteger((page - 1) * pageSize)),
}).refine(({ from, to }) => {
  // Разность календарных дат, без зависимости от часового пояса процесса.
  const days = (Date.parse(to) - Date.parse(from)) / 86_400_000 + 1;
  return days >= 1 && days <= 366;
}, { path: ['to'], message: 'Выберите период от 1 до 366 дней включительно' });

export async function dialogReport(companyId: string, query: unknown) {
  const { from, to, page } = params.parse(query);
  // Один снимок для итогов и страницы. Тексты читаем только для строк страницы.
  const { rows } = await pool.query(`
    WITH calendar AS (
      SELECT $2::date + i AS day FROM generate_series(0, $3::date - $2::date) AS i
    ), selected AS (
      SELECT m.company_id, m.thread_id, m.ig_id, m.sent_at, t.username, t.full_name,
             i.status AS incoming_status, i.checked_at AS incoming_checked_at,
             (m.sent_at AT TIME ZONE 'Europe/Moscow')::date AS day
      FROM instagram.messages m
      JOIN instagram.threads t USING (company_id, thread_id)
      LEFT JOIN instagram.assistant_incoming_results i USING (company_id, thread_id, ig_id)
      WHERE m.company_id = $1 AND m.from_me AND m.author_name = 'Ассистент' AND m.author_id IS NULL
        AND m.sent_at >= ($2::date::timestamp AT TIME ZONE 'Europe/Moscow')
        AND m.sent_at < (($3::date + 1)::timestamp AT TIME ZONE 'Europe/Moscow')
    ), daily AS (
      SELECT day, count(DISTINCT thread_id) AS users, count(ig_id) AS messages,
             count(*) FILTER (WHERE incoming_status='incoming_unread') AS incoming_unread,
             count(*) FILTER (WHERE incoming_status='incoming_read') AS incoming_read,
             count(*) FILTER (WHERE incoming_status='incoming_unknown') AS incoming_unknown
      FROM calendar LEFT JOIN selected USING (day) GROUP BY day
    ), page_rows AS (
      SELECT * FROM selected ORDER BY sent_at DESC, ig_id DESC LIMIT $4 OFFSET $5
    ), details AS (
      SELECT s.sent_at, s.ig_id, json_build_object(
        'username', s.username, 'full_name', s.full_name, 'sent_at', s.sent_at,
        'body', m.body, 'msg_type', m.msg_type,
        'status', coalesce(r.status, 'unknown'), 'checked_at', r.checked_at,
        'incoming_status', s.incoming_status, 'incoming_checked_at', s.incoming_checked_at
      ) AS item
      FROM page_rows s
      JOIN instagram.messages m USING (company_id, thread_id, ig_id)
      LEFT JOIN instagram.assistant_unread_results r USING (company_id, thread_id, ig_id)
    )
    SELECT count(DISTINCT thread_id)::int AS users, count(*)::int AS messages,
           (SELECT json_agg(daily ORDER BY day) FROM daily) AS days,
           coalesce((SELECT json_agg(item ORDER BY sent_at DESC, ig_id DESC) FROM details), '[]') AS items
    FROM selected`, [companyId, from, to, pageSize, (page - 1) * pageSize]);
  return { from, to, page, pageSize, ...rows[0] };
}
