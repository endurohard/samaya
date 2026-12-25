import type { PoolClient } from 'pg';
import { pool } from './db';
import { config } from './config';
import { HttpError } from './middleware';
import { zonedWallTimeToUtc, zonedLocalDate } from './tz';

export interface ServiceSnapshot {
  id: string;
  name: string;
  price: number;
  duration_minutes: number;
}

/**
 * Загружает услуги по списку id и проверяет, что они принадлежат компании
 * и активны. Возвращает snapshot для записи в booking_services.
 */
export async function loadServiceSnapshots(
  client: PoolClient,
  companyId: string,
  serviceIds: string[],
): Promise<ServiceSnapshot[]> {
  if (serviceIds.length === 0) {
    throw new HttpError(400, 'at least one service required', 'NO_SERVICES');
  }
  const { rows } = await client.query(
    `SELECT id, name, price::float8 AS price, duration_minutes
     FROM salons.services
     WHERE company_id = $1 AND id = ANY($2::uuid[]) AND is_active = TRUE
     ORDER BY name`,
    [companyId, serviceIds],
  );
  if (rows.length !== serviceIds.length) {
    throw new HttpError(400, 'some service ids not found or inactive', 'INVALID_SERVICES');
  }
  return rows as ServiceSnapshot[];
}

/**
 * Мастер (role='master') может действовать только со своими записями. Роль master
 * привязана к users.users.id (req.auth.sub) через salons.masters.user_id.
 * Бросает 403, если актор — мастер и masterId не его. Owner/admin проходят.
 */
export async function assertMasterActor(
  client: Pick<PoolClient, 'query'>,
  companyId: string,
  role: string,
  userId: string,
  masterId: string,
): Promise<void> {
  if (role !== 'master') return;
  const { rows } = await client.query(
    `SELECT 1 FROM salons.masters
     WHERE company_id = $1 AND id = $2 AND user_id = $3`,
    [companyId, masterId, userId],
  );
  if (!rows[0]) {
    throw new HttpError(403, 'мастер может работать только со своими записями', 'NOT_OWN_MASTER');
  }
}

/**
 * Проверяет, что мастер принадлежит компании и активен.
 */
export async function assertMaster(
  client: PoolClient,
  companyId: string,
  masterId: string,
): Promise<void> {
  const { rows } = await client.query(
    `SELECT id FROM salons.masters
     WHERE company_id = $1 AND id = $2 AND is_active = TRUE FOR UPDATE`,
    [companyId, masterId],
  );
  if (!rows[0]) throw new HttpError(404, 'master not found or inactive', 'MASTER_NOT_FOUND');
}

/**
 * Объединяет дату YYYY-MM-DD и время HH:MM[:SS] в Date с учётом часового пояса
 * компании (config.COMPANY_TZ_OFFSET, '+03:00' по умолчанию).
 */
// Настенное время компании (дата + время из графика) → UTC-момент.
// При наличии IANA-таймзоны компании используем её (учёт DST), иначе — фиксированный
// офсет из конфига (обратная совместимость / single-salon).
export function toCompanyTime(date: string, time: string, tz?: string | null): Date {
  const t = time.length === 5 ? `${time}:00` : time;
  if (tz) return zonedWallTimeToUtc(date, t, tz);
  return new Date(`${date}T${t}${config.COMPANY_TZ_OFFSET}`);
}

// Смещение компании (например '+03:00') в минутах.
function companyOffsetMinutes(): number {
  const m = /^([+-])(\d{2}):(\d{2})$/.exec(config.COMPANY_TZ_OFFSET);
  if (!m) return 0;
  const sign = m[1] === '-' ? -1 : 1;
  return sign * (Number(m[2]) * 60 + Number(m[3]));
}

// Старые Node не принимают '+05:30' как имя зоны: сдвигаем дату и печатаем в UTC.
export function formatCompanyDateTime(instant: Date | string, tz: string | null, options: Intl.DateTimeFormatOptions): string {
  const date = new Date(instant);
  return tz
    ? date.toLocaleString('ru-RU', { ...options, timeZone: tz })
    : new Date(date.getTime() + companyOffsetMinutes() * 60_000).toLocaleString('ru-RU', { ...options, timeZone: 'UTC' });
}

// Локальная (в TZ компании) дата YYYY-MM-DD для момента времени.
export function companyLocalDate(instant: Date, tz?: string | null): string {
  if (tz) return zonedLocalDate(instant, tz);
  const shifted = new Date(instant.getTime() + companyOffsetMinutes() * 60_000);
  return shifted.toISOString().slice(0, 10);
}

// IANA-таймзона компании из профиля (напр. 'Europe/Moscow'); null → фиксированный офсет.
export async function getCompanyTimezone(
  client: Pick<PoolClient, 'query'>,
  companyId: string,
): Promise<string | null> {
  const { rows } = await client.query<{ timezone: string | null }>(
    `SELECT salons.pg_company_timezone(timezone) AS timezone FROM salons.company_profile WHERE company_id = $1`,
    [companyId],
  );
  const timezone = rows[0]?.timezone;
  if (!timezone) return null;
  // PostgreSQL принимает также некоторые сокращения и POSIX-зоны, которых нет в Intl.
  try {
    new Intl.DateTimeFormat('en', { timeZone: timezone });
    return timezone;
  } catch (e) {
    if (e instanceof RangeError) return null;
    throw e;
  }
}

/**
 * По умолчанию требует будущее время и проверяет рабочую смену мастера.
 * Только сервер private-create с проверенным backdate может передать allowPast;
 * опция не отменяет проверку города, выходного и границ смены.
 * Бросает HttpError при нарушении. Использует ту же TZ, что и генерация слотов.
 */
export async function assertBookingWithinSchedule(
  client: PoolClient,
  companyId: string,
  masterId: string,
  startsAt: Date,
  endsAt: Date,
  city?: string | null,
  options: { allowPast?: boolean; timezone?: string | null } = {},
): Promise<string | null> {
  if (!Number.isFinite(startsAt.getTime()) || !Number.isFinite(endsAt.getTime()) || endsAt <= startsAt) {
    throw new HttpError(400, 'некорректная длительность записи', 'BAD_RANGE');
  }
  if (!options.allowPast && startsAt.getTime() <= Date.now()) {
    throw new HttpError(400, 'время записи в прошлом', 'PAST_TIME');
  }
  const tz = options.timezone === undefined ? await getCompanyTimezone(client, companyId) : options.timezone;
  const workDate = companyLocalDate(startsAt, tz);
  const schedRes = await client.query(
    `SELECT start_time::text AS start_time, end_time::text AS end_time, is_day_off, city
     FROM salons.master_schedules
     WHERE company_id = $1 AND master_id = $2 AND work_date = $3::date
       AND ($5::boolean OR city IS NOT DISTINCT FROM $4::text)
     FOR SHARE`,
    [companyId, masterId, workDate, city ?? null, city === undefined],
  );
  const sched = schedRes.rows[0] as { start_time: string; end_time: string; is_day_off: boolean; city?: string | null } | undefined;
  if (!sched || sched.is_day_off) {
    throw new HttpError(400, 'мастер не работает в это время', 'OUTSIDE_SCHEDULE');
  }
  const dayStart = toCompanyTime(workDate, sched.start_time, tz);
  const dayEnd = toCompanyTime(workDate, sched.end_time, tz);
  if (startsAt < dayStart || endsAt > dayEnd) {
    throw new HttpError(400, 'время записи вне рабочего графика мастера', 'OUTSIDE_SCHEDULE');
  }
  // У мастера одна смена на дату. Старые публичные формы не передают город,
  // поэтому берём фактический город смены, а не подменяем его Москвой/NULL.
  return sched.city ?? null;
}

/**
 * Проверяет, что интервал не попадает на «занятое время» мастера (перерыв,
 * обучение и т.п.). Блокировки лежат в отдельной таблице, поэтому EXCLUDE на
 * bookings их не ловит — проверяем явно на всех путях создания записи.
 */
export async function assertNoTimeBlock(
  client: PoolClient,
  companyId: string,
  masterId: string,
  startsAt: Date,
  endsAt: Date,
): Promise<void> {
  const { rows } = await client.query(
    `SELECT starts_at, ends_at, reason
     FROM bookings.time_blocks
     WHERE company_id = $1 AND master_id = $2
       AND tstzrange(starts_at, ends_at) && tstzrange($3::timestamptz, $4::timestamptz)
     LIMIT 1`,
    [companyId, masterId, startsAt.toISOString(), endsAt.toISOString()],
  );
  if (rows[0]) {
    const reason = rows[0].reason ? `: ${rows[0].reason}` : '';
    throw new HttpError(409, `время занято мастером${reason}`, 'TIME_BLOCKED');
  }
}
