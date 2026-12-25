import type { PoolClient } from 'pg';
import { config } from './config';
import { HttpError } from './middleware';
import { intlCompanyTimezone } from './company-timezone';

type ScheduleKey = { master_id: string; date: string };
export type ScheduleSnapshot = { start_time: string | null; end_time: string | null; is_day_off: boolean; city: string | null };
export type ScheduleState = ScheduleKey & { snapshot: ScheduleSnapshot | null };

export async function readScheduleState(client: PoolClient, companyId: string, keys: ScheduleKey[]): Promise<ScheduleState[]> {
  if (!keys.length) return [];
  const { rows } = await client.query<ScheduleState>(`
    SELECT k.master_id, k.date::text AS date,
           CASE WHEN s.id IS NOT NULL THEN jsonb_build_object('is_day_off', s.is_day_off,
                'start_time', s.start_time::text, 'end_time', s.end_time::text, 'city', s.city) END AS snapshot
      FROM (SELECT DISTINCT * FROM jsonb_to_recordset($2::jsonb) AS k(master_id uuid, date date)) k
      LEFT JOIN salons.master_schedules s ON s.company_id = $1 AND s.master_id = k.master_id AND s.work_date = k.date
     ORDER BY k.master_id, k.date`, [companyId, JSON.stringify(keys)]);
  return rows;
}

export function scheduleChanges(before: ScheduleState[], after: ScheduleState[]) {
  return after.map((state, index) => ({ master_id: state.master_id, date: state.date,
    before: before[index].snapshot, after: state.snapshot }));
}

type ScheduleChange = ReturnType<typeof scheduleChanges>[number];

export async function writeScheduleAudit(client: PoolClient, companyId: string, actorId: string, changes: ScheduleChange[]) {
  if (!changes.length) return;
  await client.query(`
    INSERT INTO salons.schedule_audit (company_id, master_id, work_date, actor_id, before, after)
    SELECT $1, master_id, date, $3, before, after
      FROM jsonb_to_recordset($2::jsonb) AS c(master_id uuid, date date, before jsonb, after jsonb)
     WHERE before IS DISTINCT FROM after`, [companyId, JSON.stringify(changes), actorId]);
}

// Бронь и перенос уже держат FOR UPDATE на строке целевого мастера до COMMIT.
// График читает записи только после такого же lock (и общего lock прикреплений).
// Строки самих записей НЕ блокируем: PATCH сначала берёт строку записи, затем мастера.
export async function assertScheduleCompatible(client: PoolClient, companyId: string, changes: ScheduleChange[]) {
  if (!changes.length) return;
  const profile = await client.query<{ timezone: string | null }>(
    `SELECT salons.pg_company_timezone(timezone) AS timezone FROM salons.company_profile WHERE company_id = $1`, [companyId]);
  const timezone = intlCompanyTimezone(profile.rows[0]?.timezone);
  const { rows } = await client.query<{ date: string; count: number }>(`
    WITH changes AS (
      SELECT * FROM jsonb_to_recordset($2::jsonb) AS c(master_id uuid, date date, before jsonb, after jsonb)
      WHERE before IS DISTINCT FROM after OR (after->>'is_day_off')::boolean
    ), bounds AS (
      SELECT c.*, shift.instants[1] AS last_start, shift.instants[2] AS last_end,
             shift.instants[3] AS next_start, shift.instants[4] AS next_end
        FROM changes c
        CROSS JOIN LATERAL (
          SELECT array_agg(salons.schedule_wall_instant(wall, $4::text, $3::interval) ORDER BY ord) AS instants
            FROM unnest(ARRAY[c.date+(c.before->>'start_time')::time, c.date+(c.before->>'end_time')::time,
                              c.date+(c.after->>'start_time')::time, c.date+(c.after->>'end_time')::time]) WITH ORDINALITY AS t(wall, ord)
        ) shift
    ), coverage AS (
      SELECT c.date, b.city AS booking_city, c.after->>'city' AS next_city, c.before->>'city' AS last_city,
             (c.before->>'is_day_off')::boolean AS was_day_off, (c.after->>'is_day_off')::boolean AS day_off,
             b.starts_at, b.ends_at, c.next_start, c.next_end,
             CASE WHEN c.last_start IS NOT NULL AND c.last_end IS NOT NULL
                  THEN greatest(b.starts_at, c.last_start) END AS covered_start,
             CASE WHEN c.last_start IS NOT NULL AND c.last_end IS NOT NULL
                  THEN least(b.ends_at, c.last_end) END AS covered_end
        FROM bounds c JOIN bookings.bookings b ON b.company_id=$1 AND b.master_id=c.master_id
         AND b.status IN ('pending','confirmed') AND b.ends_at > statement_timestamp()
         -- Сначала ограничиваем индекс по starts_at, затем проверяем точную локальную дату.
         AND b.starts_at >= (c.date-1)::timestamp AT TIME ZONE 'UTC'
         AND b.starts_at <  (c.date+2)::timestamp AT TIME ZONE 'UTC'
         AND COALESCE(timezone($4::text, b.starts_at), timezone($3::interval, b.starts_at))::date = c.date
    )
    SELECT date::text, count(*)::int AS count FROM coverage
     WHERE day_off
        -- Разрешаем исправлять legacy, но не явно назначать новый чужой город.
        OR (booking_city IS NOT NULL AND next_city IS NOT NULL
            AND next_city <> booking_city AND next_city IS DISTINCT FROM last_city)
        -- Не теряем даже часть записи, которую покрывала смена. Время защищаем
        -- отдельно от города, чтобы часы legacy-смены можно было исправить на месте.
        OR (was_day_off IS FALSE AND covered_start < covered_end
            AND (next_start <= covered_start AND next_end >= covered_end) IS NOT TRUE)
        -- Не стираем совпадающий город у уже полностью покрытой записи.
        OR (booking_city = last_city AND next_city IS NULL
            AND covered_start = starts_at AND covered_end = ends_at)
     GROUP BY date ORDER BY date`,
  [companyId, JSON.stringify(changes), config.COMPANY_TZ_OFFSET, timezone]);
  if (rows.length) {
    const dates = rows.map(row => `${row.date} (${row.count})`).join(', ');
    throw new HttpError(409, `График конфликтует с активными записями: ${dates}. Сохраните время и город записей в смене либо сначала перенесите или отмените записи.`,
      'SCHEDULE_BOOKING_CONFLICT');
  }
}
