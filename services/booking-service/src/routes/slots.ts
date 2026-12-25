import { Router } from 'express';
import { z } from 'zod';
import { isoDate } from '../validators';
import { pool } from '../db';
import { config } from '../config';
import { HttpError, requireRole, requirePermission } from '../middleware';
import { toCompanyTime, getCompanyTimezone, assertMasterActor } from '../services';
import { canBackdateBooking } from '../booking-permissions';
import { generateSlots } from '../slots.service';


const slotsSchema = z.object({
  city: z.enum(['Москва', 'Каспийск']).optional(),
  company_id: z.string().uuid().optional(),
  master_id: z.string().uuid(),
  date: isoDate(),
  service_ids: z.string().min(1), // CSV: "id1,id2"
  duration_overrides: z.preprocess((value) => {
    if (typeof value !== 'string') return value;
    try { return JSON.parse(value); } catch { return null; }
  }, z.record(z.string().uuid(), z.number().int().min(5).max(1440)).optional()),
  // Перенос записи: сама переносимая бронь не должна считаться занятостью,
  // иначе её текущее время выпадает из списка свободных окон — а именно его
  // администратор чаще всего и оставляет, меняя только состав услуг.
  exclude_booking_id: z.string().uuid().optional(),
});

function createSlotsRouter(staff: boolean) {
  const router = Router();
  if (staff) router.use(requireRole(['owner', 'admin', 'master']), requirePermission('bookings.add'));
  router.get('/', async (req, res, next) => {
    try {
      const q = slotsSchema.parse(req.query);
      const companyId = staff ? req.auth!.company_id : q.company_id ?? config.DEFAULT_COMPANY_ID;
      if (!companyId) throw new HttpError(400, 'company_id required (no default configured)');
      if (staff && q.company_id && q.company_id !== companyId) {
        throw new HttpError(403, 'чужая компания недоступна', 'COMPANY_MISMATCH');
      }
      if (staff) await assertMasterActor(pool, companyId, req.auth!.role, req.auth!.sub, q.master_id);
      // Только защищённый серверный маршрут может расширить список стартов.
      const allowPast = staff && canBackdateBooking(req.auth);

      const serviceIds = q.service_ids.split(',').map((s) => s.trim()).filter(Boolean);
      if (serviceIds.length === 0) {
        throw new HttpError(400, 'service_ids required', 'NO_SERVICES');
      }

      // 1. Услуги (для подсчёта общей длительности)
      const svcRes = await pool.query(
        `SELECT id, duration_minutes FROM salons.services
         WHERE company_id = $1 AND id = ANY($2::uuid[]) AND is_active = TRUE`,
        [companyId, serviceIds],
      );
      if (svcRes.rows.length !== serviceIds.length) {
        throw new HttpError(400, 'some service ids invalid', 'INVALID_SERVICES');
      }
      const totalMinutes = svcRes.rows.reduce(
        (acc: number, r: { id: string; duration_minutes: number }) => acc + (q.duration_overrides?.[r.id] ?? r.duration_minutes),
        0,
      );

      // 2. Расписание мастера на указанную дату
      const schedRes = await pool.query(
        `SELECT start_time::text AS start_time, end_time::text AS end_time, is_day_off, city
         FROM salons.master_schedules
         WHERE company_id = $1 AND master_id = $2 AND work_date = $3::date AND ($4::text IS NULL OR city = $4)`,
        [companyId, q.master_id, q.date, q.city ?? null],
      );
      if (!schedRes.rows[0] || schedRes.rows[0].is_day_off) {
        return res.json({
          items: [],
          meta: { total_duration_minutes: totalMinutes, step_minutes: 5, city: q.city ?? null, schedule: 'day_off_or_missing' },
        });
      }
      const sched = schedRes.rows[0] as { start_time: string; end_time: string; city: string | null };

      const tz = await getCompanyTimezone(pool, companyId);
      const dayStart = toCompanyTime(q.date, sched.start_time, tz);
      const dayEnd = toCompanyTime(q.date, sched.end_time, tz);

      // 3. Активные брони этого мастера, пересекающие день
      const bookRes = await pool.query(
        `SELECT starts_at, ends_at FROM bookings.bookings
         WHERE company_id = $1 AND master_id = $2
           AND status IN ('pending', 'confirmed')
           AND starts_at < $3 AND ends_at > $4
           AND ($5::uuid IS NULL OR id <> $5::uuid)`,
        [
          companyId, q.master_id, dayEnd.toISOString(), dayStart.toISOString(),
          q.exclude_booking_id ?? null,
        ],
      );

      // 3b. «Занятое время» мастера — для генератора слотов это такая же занятость,
      // как бронь, поэтому просто подмешиваем к списку интервалов.
      const blockRes = await pool.query(
        `SELECT starts_at, ends_at FROM bookings.time_blocks
         WHERE company_id = $1 AND master_id = $2
           AND starts_at < $3 AND ends_at > $4`,
        [companyId, q.master_id, dayEnd.toISOString(), dayStart.toISOString()],
      );

      // Шаг выбора старта не равен длительности услуги и не зависит от старого env (15 минут).
      const stepMs = 5 * 60_000;
      const durMs = totalMinutes * 60_000;
      const busy = [...bookRes.rows, ...blockRes.rows];
      const now = Date.now();
      const slots = generateSlots(dayStart, dayEnd, durMs, stepMs, busy)
        .filter((slot) => allowPast || new Date(slot.starts_at).getTime() > now);

      return res.json({
        items: slots,
        meta: {
          total_duration_minutes: totalMinutes,
          step_minutes: 5,
          city: sched.city ?? null,
          schedule: { start_time: sched.start_time, end_time: sched.end_time },
          // Таймзона салона — чтобы виджет показывал время слотов в TZ салона,
          // а не в TZ браузера клиента (клиент может быть в другом поясе).
          timezone: tz ?? config.COMPANY_TZ_OFFSET,
          booked_count: bookRes.rows.length,
          blocked_count: blockRes.rows.length,
        },
      });
    } catch (e) { return next(e); }
  });
  return router;
}

export const staffSlotsRoutes = createSlotsRouter(true);
export default createSlotsRouter(false);
