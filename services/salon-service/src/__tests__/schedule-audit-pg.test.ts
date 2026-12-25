import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import { SignJWT } from 'jose';
import type { Pool } from 'pg';

const databaseUrl = process.env.SCHEDULE_AUDIT_TEST_DATABASE_URL;
vi.mock('../../../booking-service/src/notify', () => ({ notifyMasterNewBooking: vi.fn() }));
const secret = 'schedule-audit-only-local-fixture-key';
const date = '2099-01-05';
const nextDate = '2099-01-06';
const moscow = 'Москва';
const kaspiysk = 'Каспийск';
const configuredOffset = '+05:30';
const clientName = 'Не показывать клиентку';
const shift = (work_date = date, city: string | null = moscow, start_time = '09:00', end_time = '18:00') =>
  ({ work_date, start_time, end_time, city });
let pool: Pool, bookingPool: Pool, server: Server, url: string;
let company: string, master: string, assistant: string, actor: string;

async function call(path: string, options: { body?: unknown; method?: string; role?: string; permissions?: Record<string, boolean>; tenant?: string; anonymous?: boolean } = {}) {
  const token = await new SignJWT({ type: 'access', company_id: options.tenant ?? company,
    role: options.role ?? 'owner', permissions: options.permissions })
    .setProtectedHeader({ alg: 'HS256' }).setSubject(actor).setExpirationTime('1h').sign(new TextEncoder().encode(secret));
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (!options.anonymous) headers.authorization = `Bearer ${token}`;
  const result = await fetch(url + path, { method: options.method ?? (options.body === undefined ? 'GET' : 'PUT'), headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body), signal: AbortSignal.timeout(6000) });
  return { status: result.status, body: result.headers.get('content-type')?.includes('application/json') ? await result.json() : null };
}
const save = (...items: unknown[]) => call(`/api/salons/schedule/${master}`, { body: { items } });
const historyPath = (id: string, from = date, to = nextDate) => `/api/salons/schedule/${id}/history?from=${from}&to=${to}`;
async function seedShift(id: string, day = date, city: string | null = moscow, start = '09:00', end = '18:00') {
  await pool.query(`INSERT INTO salons.master_schedules(company_id,master_id,work_date,start_time,end_time,city)
    VALUES($1,$2,$3,$4,$5,$6)`, [company,id,day,start,end,city]);
}
async function seedBooking({ id = master, day = date, city = moscow as string | null, start = '10:00', end = '11:00', status = 'confirmed', offset = '+03:00' } = {}) {
  const result = await pool.query(`INSERT INTO bookings.bookings(company_id,master_id,starts_at,ends_at,city,status,client_phone,client_name)
    VALUES($1,$2,$3,$4,$5,$6,'+79991112233',$7) RETURNING id`, [company,id,`${day}T${start}:00${offset}`,`${day}T${end}:00${offset}`,city,status,clientName]);
  return result.rows[0].id as string;
}

async function seedService() {
  const { rows } = await pool.query(`INSERT INTO salons.services(company_id,name,price,duration_minutes)
    VALUES($1,'Тестовая процедура',1000,60) RETURNING id`, [company]);
  return rows[0].id as string;
}

async function waitForLock(queryPart: string, event?: string) {
  for (let attempt = 0; attempt < 200; attempt++) {
    const found = await pool.query(`SELECT 1 FROM pg_stat_activity WHERE datname=current_database()
      AND wait_event_type='Lock' AND position($1 in query)>0 AND ($2::text IS NULL OR wait_event=$2)`, [queryPart, event ?? null]);
    if (found.rowCount) return;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  throw new Error(`Не дождались блокировки: ${queryPart}`);
}

async function testRace(table: 'bookings.bookings' | 'salons.master_schedules', first: () => ReturnType<typeof call>,
  second: () => ReturnType<typeof call>, firstSql: string, verify: (a: Awaited<ReturnType<typeof call>>, b: Awaited<ReturnType<typeof call>>) => void) {
  const gate = await pool.connect();
  const pending: ReturnType<typeof call>[] = [];
  try {
    await gate.query(`CREATE FUNCTION salons.schedule_audit_test_gate() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN PERFORM pg_advisory_xact_lock(96373); RETURN NEW; END $$;
      CREATE TRIGGER schedule_audit_test_gate BEFORE INSERT OR UPDATE ON ${table}
      FOR EACH ROW EXECUTE FUNCTION salons.schedule_audit_test_gate()`);
    await gate.query('BEGIN');
    await gate.query('SELECT pg_advisory_xact_lock(96373)');
    pending.push(first());
    await waitForLock(firstSql, 'advisory');
    pending.push(second());
    await waitForLock('FROM salons.masters');
    await gate.query('COMMIT');
    const [a, b] = await Promise.all(pending);
    verify(a, b);
  } finally {
    await gate.query('ROLLBACK');
    await Promise.allSettled(pending);
    await gate.query(`DROP TRIGGER IF EXISTS schedule_audit_test_gate ON ${table}; DROP FUNCTION IF EXISTS salons.schedule_audit_test_gate()`);
    gate.release();
  }
}

// Запуск: SCHEDULE_AUDIT_TEST_DATABASE_URL=postgresql://127.0.0.1:55673/samaya_schedule_audit_test
// Используется отдельный кластер с настоящими миграциями, без сетевых сервисов проекта.
describe.skipIf(!databaseUrl)('Расписание: HTTP + JWT + PostgreSQL', () => {
  beforeAll(async () => {
    const db = new URL(databaseUrl!);
    if (!['postgres:', 'postgresql:'].includes(db.protocol) || db.hostname !== '127.0.0.1'
      || db.port !== '55673' || db.pathname !== '/samaya_schedule_audit_test' || db.search || db.hash) {
      throw new Error('Требуется изолированная БД 127.0.0.1:55673/samaya_schedule_audit_test');
    }
    vi.stubEnv('DATABASE_URL', databaseUrl!);
    vi.stubEnv('JWT_SECRET', secret);
    vi.stubEnv('COMPANY_TZ_OFFSET', configuredOffset);
    vi.stubEnv('LOG_LEVEL', 'silent');
    pool = (await import('../db')).pool;
    expect((await pool.query(`SELECT current_database() AS db, inet_server_port() AS port, host(inet_server_addr()) AS addr`)).rows[0])
      .toEqual({ db: 'samaya_schedule_audit_test', port: 55673, addr: '127.0.0.1' });
    const { default: router } = await import('../routes/schedule');
    const { default: companyRouter } = await import('../routes/company');
    const { authenticate, errorHandler, requirePermission } = await import('../middleware');
    const { app: bookings } = await import('../../../booking-service/src/index');
    bookingPool = (await import('../../../booking-service/src/db')).pool;
    const app = express(); app.use(express.json()); app.use('/api/salons/schedule', router);
    app.use('/api/salons/company', authenticate,
      (req, res, next) => req.method === 'GET' ? next() : requirePermission('settings.manage')(req, res, next), companyRouter);
    app.use(errorHandler);
    app.use(bookings);
    await new Promise<void>(resolve => { server = app.listen(0, '127.0.0.1', resolve); });
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  beforeEach(async () => {
    [company, master, assistant, actor] = Array.from({ length: 4 }, () => randomUUID());
    await pool.query(`INSERT INTO salons.masters(id,company_id,display_name) VALUES($1,$3,'Врач'),($2,$3,'Ассистент')`, [master,assistant,company]);
    await pool.query(`INSERT INTO salons.company_profile(company_id,timezone) VALUES($1,'Europe/Moscow')`, [company]);
  });
  afterAll(async () => {
    if (server) await new Promise<void>(resolve => server.close(() => resolve()));
    if (bookingPool) await bookingPool.end();
    if (pool) await pool.end();
    vi.unstubAllEnvs();
  });

  it.each(['смена', 'прикрепление'])('требует schedule.edit у администратора: %s', async kind => {
    await seedShift(master);
    const [path, body] = kind === 'смена'
      ? [`/api/salons/schedule/${master}`, { items: [shift(date, moscow, '10:00')] }]
      : ['/api/salons/schedule/assistants/all', { items: [{ assistant_id: assistant, master_id: master, work_date: date }] }];
    const write = (role: string, permissions?: Record<string, boolean>) => call(path, { body, role, permissions });
    for (const permissions of [{ 'schedule.view': true, 'schedule.edit': false }, { 'schedule.view': true }, undefined]) {
      expect(await write('admin', permissions)).toMatchObject({ status: 403, body: { code: 'PERMISSION_DENIED' } });
    }
    expect((await write('master', { 'schedule.edit': true })).status).toBe(403);
    expect((await pool.query(`SELECT master_id, start_time::text FROM salons.master_schedules WHERE company_id=$1`, [company])).rows)
      .toEqual([{ master_id: master, start_time: '09:00:00' }]);
    expect((await pool.query(`SELECT 1 FROM salons.assistant_assignments WHERE company_id=$1`, [company])).rowCount).toBe(0);
    expect((await call(historyPath(kind === 'смена' ? master : assistant))).body.items).toEqual([]);
    expect((await write('admin', { 'schedule.edit': true })).status).toBe(200);
    expect((await write('owner', { 'schedule.edit': false })).status).toBe(200);
  });

  it('отклоняет сужение, сообщает даты и число записей без ПД и откатывает всю пачку', async () => {
    await seedShift(master);
    await seedShift(master, nextDate);
    await seedBooking();
    await seedBooking({ start: '11:00', end: '12:00', status: 'pending' });
    await seedBooking({ day: nextDate });
    const result = await save(shift('2099-01-04'), shift(date, moscow, '12:00'), { work_date: nextDate, is_day_off: true });
    expect(result).toMatchObject({ status: 409, body: { code: 'SCHEDULE_BOOKING_CONFLICT' } });
    expect(result.body.error).toContain(`${date} (2)`);
    expect(result.body.error).toContain(`${nextDate} (1)`);
    expect(JSON.stringify(result.body)).not.toMatch(/79991112233|Не показывать клиентку/);
    expect((await pool.query(`SELECT work_date::text AS date, start_time::text AS start_time, is_day_off FROM salons.master_schedules
      WHERE company_id=$1 ORDER BY work_date`, [company])).rows).toEqual([
      { date, start_time: '09:00:00', is_day_off: false }, { date: nextDate, start_time: '09:00:00', is_day_off: false },
    ]);
    expect(await call(historyPath(master))).toEqual({ status: 200, body: { items: [] } });
  });

  it('показывает автора и канонические снимки только реальных изменений в пределах компании и выбранных дат', async () => {
    await seedShift(master, date, null);
    const history = () => call(historyPath(master));
    expect(await history()).toEqual({ status: 200, body: { items: [] } });
    expect((await save(shift(date, null, '10:00'), shift(nextDate))).status).toBe(200);
    expect((await save(shift(date, null, '10:00'))).status).toBe(200);
    expect((await save(shift(date, null, '11:00'))).status).toBe(200);
    const reply = await history();
    expect(reply.status).toBe(200);
    expect(reply.body.items).toHaveLength(3);
    expect(reply.body.items[0]).toMatchObject({ date, actor_id: actor, master_id: master,
      before: { is_day_off: false, start_time: '10:00:00', end_time: '18:00:00', city: null },
      after: { is_day_off: false, start_time: '11:00:00', end_time: '18:00:00', city: null },
      changed_at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/), id: expect.any(String),
    });
    expect(reply.body.items.find((item: { date: string }) => item.date === nextDate)).toMatchObject({ before: null, after: { city: moscow } });
    expect((await call(historyPath(master, nextDate, nextDate))).body.items).toHaveLength(1);
    expect((await call(historyPath(master, nextDate, date))).status).toBe(400);
    expect((await call(historyPath('invalid'))).status).toBe(400);
    expect((await call(historyPath(master), { anonymous: true })).status).toBe(401);
    for (const role of ['master', 'admin']) {
      expect((await call(historyPath(master), { role, permissions: { 'schedule.edit': true } })).status).toBe(403);
      expect((await call(historyPath(master), { role, permissions: { 'schedule.view': true } })).body).toEqual(reply.body);
    }
    expect(await call(historyPath(master), { tenant: randomUUID() })).toEqual({ status: 200, body: { items: [] } });
  });

  it('журналирует автосмену ассистента, но не прикрепление без изменения смены', async () => {
    await seedShift(master);
    const assignment = { assistant_id: assistant, master_id: master, work_date: date };
    const attach = (item: unknown) => call('/api/salons/schedule/assistants/all', { body: { items: [item] } });
    expect((await attach(assignment)).status).toBe(200);
    expect((await attach(assignment)).status).toBe(200);
    expect((await attach({ ...assignment, master_id: null })).status).toBe(200);
    const result = await call(historyPath(assistant));
    expect(result.status).toBe(200);
    expect(result.body.items).toHaveLength(1);
    expect(result.body.items[0]).toMatchObject({ actor_id: actor, master_id: assistant, date, before: null,
      after: { is_day_off: false, city: moscow, start_time: '09:00:00', end_time: '18:00:00' } });
    expect((await call(historyPath(master))).body.items).toEqual([]);
  });

  it('чинит отсутствующую смену с legacy-записью, не выводя её город из графика', async () => {
    const id = await seedBooking({ city: null });
    expect(await save({ work_date: date, is_day_off: true })).toMatchObject({ status: 409, body: { code: 'SCHEDULE_BOOKING_CONFLICT' } });
    expect((await save(shift())).status).toBe(200);
    expect(await save(shift(date, moscow, '10:01'))).toMatchObject({ status: 409, body: { code: 'SCHEDULE_BOOKING_CONFLICT' } });
    expect((await pool.query('SELECT city FROM bookings.bookings WHERE id=$1', [id])).rows).toEqual([{ city: null }]);
  });

  it('разрешает частичное исправление старой несовместимости, но не присваивает известной записи чужой город', async () => {
    await seedShift(master, date, null, '12:00');
    await seedBooking();
    expect(await save(shift(date, kaspiysk, '11:00'))).toMatchObject({ status: 409, body: { code: 'SCHEDULE_BOOKING_CONFLICT' } });
    expect((await save(shift(date, moscow, '11:00'))).status).toBe(200);
    expect((await save(shift(date, moscow, '09:00'))).status).toBe(200);
    expect(await save(shift(date, null))).toMatchObject({ status: 409, body: { code: 'SCHEDULE_BOOKING_CONFLICT' } });
    expect(await save(shift(date, kaspiysk))).toMatchObject({ status: 409, body: { code: 'SCHEDULE_BOOKING_CONFLICT' } });
  });

  it.each([moscow, null, kaspiysk])('не уменьшает частичное покрытие записи и позволяет расширить смену без смены города (%s)', async city => {
    await seedShift(master, date, city, '12:00');
    const bookingId = await seedBooking({ start: '11:00', end: '12:30' });
    const updateTime = (start_time: string, end_time = '18:00') => save({ work_date: date, start_time, end_time });
    for (const [start, end] of [['13:00', '18:00'], ['11:00', '12:00']]) {
      expect(await updateTime(start, end)).toMatchObject({ status: 409, body: { code: 'SCHEDULE_BOOKING_CONFLICT' } });
    }
    expect((await pool.query(`SELECT start_time::text, city FROM salons.master_schedules WHERE master_id=$1`, [master])).rows)
      .toEqual([{ start_time: '12:00:00', city }]);
    expect((await call(historyPath(master))).body.items).toEqual([]);
    expect((await updateTime('11:30')).status).toBe(200);
    expect((await updateTime('11:00')).status).toBe(200);
    expect((await pool.query(`SELECT start_time::text, city FROM salons.master_schedules WHERE master_id=$1`, [master])).rows)
      .toEqual([{ start_time: '11:00:00', city }]);
    expect((await pool.query(`SELECT city FROM bookings.bookings WHERE id=$1`, [bookingId])).rows).toEqual([{ city: moscow }]);
  });

  it('не блокирует выходной из-за завершённых, отменённых, неявок и уже прошедших записей', async () => {
    await seedShift(master);
    for (const status of ['completed', 'canceled', 'no_show']) await seedBooking({ status });
    await seedBooking({ day: '2021-01-05' });
    expect((await save({ work_date: date, is_day_off: true }, { work_date: '2021-01-05', is_day_off: true })).status).toBe(200);
  });

  it('учитывает календарную дату записи в часовом поясе компании, а не UTC', async () => {
    await pool.query(`UPDATE salons.company_profile SET timezone='Asia/Yekaterinburg' WHERE company_id=$1`, [company]);
    await seedShift(master, date, moscow, '00:00', '02:00');
    await seedBooking({ start: '00:15', end: '01:00', offset: '+05:00' });
    expect((await save({ work_date: '2099-01-04', is_day_off: true })).status).toBe(200);
    expect(await save(shift(date, moscow, '00:30', '02:00'))).toMatchObject({ status: 409, body: { code: 'SCHEDULE_BOOKING_CONFLICT' } });
  });

  it.each(['Not/AZone', '   ', 'MSK', 'CET', 'IST'])('читает legacy-зону %s без записи профиля', async timezone => {
    await pool.query(`UPDATE salons.company_profile SET timezone=$2 WHERE company_id=$1`, [company, timezone]);
    await seedShift(master, date, moscow, '00:00', '02:00');
    const id = await seedBooking({ start: '00:15', end: '01:00', offset: configuredOffset });
    expect(await call(`/api/bookings?from=${date}&to=${date}`)).toMatchObject({ status: 200, body: {
      meta: { timezone: configuredOffset }, items: [{ id, schedule_conflicts: [] }],
    } });
    expect(await save(shift(date, moscow, '00:30', '02:00'))).toMatchObject({ status: 409, body: { code: 'SCHEDULE_BOOKING_CONFLICT' } });
    expect((await call('/api/salons/company')).body.timezone).toBe(timezone);
    expect((await pool.query(`SELECT timezone FROM salons.company_profile WHERE company_id=$1`, [company])).rows)
      .toEqual([{ timezone }]);
    expect((await call(historyPath(master))).body.items).toEqual([]);
  });

  it('отклоняет новые невалидные зоны через HTTP без частичной правки профиля', async () => {
    const path = '/api/salons/company';
    const before = await call(path);
    for (const timezone of ['Not/AZone', '', null, 3, '  Europe/Moscow  ', '+03:00', 'CET', 'IST']) {
      expect(await call(path, { body: { timezone, name: 'Не сохранять' } }))
        .toMatchObject({ status: 400, body: { code: 'INVALID_TIMEZONE' } });
      expect(await call(path)).toEqual(before);
    }
    expect(await call(path, { body: { timezone: 'Asia/Yekaterinburg' } }))
      .toMatchObject({ status: 200, body: { timezone: 'Asia/Yekaterinburg' } });
    expect((await pool.query(`SELECT timezone FROM salons.company_profile WHERE company_id=$1`, [company])).rows)
      .toEqual([{ timezone: 'Asia/Yekaterinburg' }]);
    const newTenant = randomUUID();
    expect(await call(path, { tenant: newTenant, body: { timezone: 'Not/AZone' } }))
      .toMatchObject({ status: 400, body: { code: 'INVALID_TIMEZONE' } });
    expect((await pool.query(`SELECT timezone FROM salons.company_profile WHERE company_id=$1`, [newTenant])).rows).toEqual([]);
    expect(await call(path, { tenant: newTenant, body: { timezone: 'Asia/Yekaterinburg' } }))
      .toMatchObject({ status: 200, body: { timezone: 'Asia/Yekaterinburg' } });
  });

  it('публичная запись с legacy-зоной ставит подтверждение с местным временем в outbox', async () => {
    await pool.query(`UPDATE salons.company_profile SET timezone='Not/AZone' WHERE company_id=$1`, [company]);
    await seedShift(master, date, moscow, '00:00', '02:00');
    const service = await seedService();
    const created = await call('/api/bookings/public/create', { method: 'POST', body: {
      company_id: company, master_id: master, service_ids: [service], starts_at: `${date}T00:15:00${configuredOffset}`,
      city: moscow, client_phone: '+799****2233', client_name: clientName, client_email: 'test@example.invalid', pd_consent: true,
    } });
    expect(created.status).toBe(201);
    const { rows } = await pool.query(`SELECT payload->>'subject' AS subject FROM bookings.notification_outbox
      WHERE company_id=$1 AND source_id=$2 AND kind='booking_confirmation'`, [company, created.body.booking_id]);
    expect(rows).toEqual([{ subject: expect.stringContaining('00:15') }]);
  });

  it.each(['missing', 'empty', 'invalid'])('использует офсет booking-service при %s timezone', async profile => {
    if (profile === 'missing') await pool.query(`DELETE FROM salons.company_profile WHERE company_id=$1`, [company]);
    else await pool.query(`UPDATE salons.company_profile SET timezone=$2 WHERE company_id=$1`, [company, profile === 'empty' ? '' : 'Not/AZone']);
    await seedShift(master, date, moscow, '00:00', '02:00');
    const service = await seedService();
    const slots = await call(`/api/bookings/staff-slots?master_id=${master}&date=${date}&service_ids=${service}`);
    expect(slots).toMatchObject({ status: 200, body: { meta: { timezone: configuredOffset } } });
    expect(slots.body.items[0].starts_at).toBe(new Date(`${date}T00:00:00${configuredOffset}`).toISOString());
    const created = await call('/api/bookings', { method: 'POST', body: {
      master_id: master, service_ids: [service], starts_at: `${date}T00:15:00${configuredOffset}`,
      city: moscow, client_phone: '+799****2233', client_name: clientName, pd_consent: true,
    } });
    expect(created.status).toBe(201);
    expect((await save({ work_date: '2099-01-04', is_day_off: true })).status).toBe(200);
    expect(await save(shift(date, moscow, '00:30', '02:00'))).toMatchObject({ status: 409, body: { code: 'SCHEDULE_BOOKING_CONFLICT' } });
    expect((await call(`/api/bookings?from=${date}&to=${date}`)).body.meta).toEqual({ timezone: configuredOffset });
  });

  it('возвращает только эффективную TZ из профиля своего tenant даже при пустом списке журнала', async () => {
    await pool.query(`UPDATE salons.company_profile SET timezone='Asia/Yekaterinburg' WHERE company_id=$1`, [company]);
    const path = `/api/bookings?from=${date}&to=${date}`;
    const reader = { role: 'master', permissions: { 'bookings.view': true } };
    expect(await call(path, reader)).toEqual({ status: 200, body: { items: [], meta: { timezone: 'Asia/Yekaterinburg' } } });
    expect(await call(path, { ...reader, tenant: randomUUID() })).toEqual({ status: 200, body: { items: [], meta: { timezone: configuredOffset } } });
    expect((await call(path, { role: 'admin', permissions: { 'bookings.view': false } })).status).toBe(403);
    expect((await call(path, { anonymous: true })).status).toBe(401);
  });

  it.each(['Asia/Yekaterinburg', ''])('фильтрует обе границы по локальной дате компании (%s)', async timezone => {
    await pool.query(`UPDATE salons.company_profile SET timezone=$2 WHERE company_id=$1`, [company, timezone]);
    const offset = timezone ? '+05:00' : configuredOffset;
    const previous = await seedBooking({ day: '2099-01-04', start: '23:30', end: '23:59', offset });
    const early = await seedBooking({ start: '00:15', end: '01:00', offset });
    const late = await seedBooking({ start: '23:30', end: '23:59', offset });
    const following = await seedBooking({ day: nextDate, start: '00:00', end: '00:15', offset });
    await pool.query(`UPDATE bookings.bookings SET completed_at=starts_at WHERE company_id=$1`, [company]);
    const reader = { role: 'master', permissions: { 'bookings.view': true } };
    for (const by of ['starts', 'completed']) {
      const read = async (from: string, to = from) => {
        const result = await call(`/api/bookings?from=${from}&to=${to}&by=${by}`, reader);
        expect(result).toMatchObject({ status: 200, body: { meta: { timezone: timezone || offset } } });
        return result.body.items.map((row: { id: string }) => row.id);
      };
      expect(await read(date)).toEqual([early, late]);
      expect(await read('2099-01-04')).toEqual([previous]);
      expect(await read(nextDate)).toEqual([following]);
      expect(await read('2099-01-04', date)).toEqual([previous, early, late]);
    }
  });

  it('граница смены при переводе часов сравнивается с фактическим моментом записи', async () => {
    const day = '2099-10-25';
    await pool.query(`UPDATE salons.company_profile SET timezone='Europe/Berlin' WHERE company_id=$1`, [company]);
    await seedShift(master, day, moscow, '01:00', '04:00');
    await seedBooking({ day, start: '02:45', end: '02:55', offset: '+02:00' });
    expect(await save(shift(day, moscow, '02:30', '04:00'))).toMatchObject({ status: 409, body: { code: 'SCHEDULE_BOOKING_CONFLICT' } });
  });

  it('список различает два одинаковых настенных времени в повторный час Berlin', async () => {
    const day = '2099-10-25';
    await pool.query(`UPDATE salons.company_profile SET timezone='Europe/Berlin' WHERE company_id=$1`, [company]);
    await seedShift(master, day, moscow, '02:30', '04:00');
    const before = await seedBooking({ day, start: '02:45', end: '02:55', offset: '+02:00' });
    const inside = await seedBooking({ day, start: '02:45', end: '02:55', offset: '+01:00' });
    const path = `/api/bookings?from=${day}&to=${day}`;
    expect(await call(path, { role: 'master', permissions: { 'bookings.view': true } })).toMatchObject({
      status: 200, body: { items: [{ id: before, schedule_conflicts: ['outside_shift'] }, { id: inside, schedule_conflicts: [] }] },
    });
  });

  it('причины конфликта не используют чужую смену и исключают неактивные записи', async () => {
    const foreign = randomUUID();
    await pool.query(`INSERT INTO salons.master_schedules(company_id,master_id,work_date,start_time,end_time,city)
      VALUES($1,$2,$3,'09:00','18:00',$4)`, [foreign, master, date, moscow]);
    await pool.query(`INSERT INTO salons.master_schedules(company_id,master_id,work_date,is_day_off)
      VALUES($1,$2,$3,true)`, [company, assistant, date]);
    await seedShift(master, nextDate, kaspiysk, '10:00', '11:00');
    const missing = await seedBooking();
    const dayOff = await seedBooking({ id: assistant });
    const both = await seedBooking({ day: nextDate, start: '09:30', end: '10:00' });
    const unknownCity = await seedBooking({ day: nextDate, city: null, start: '10:00', end: '11:00' });
    const inactive = await seedBooking({ day: nextDate, start: '11:00', end: '12:00', status: 'completed' });
    const path = `/api/bookings?from=${date}&to=${nextDate}`;
    const result = await call(path);
    expect(result.status).toBe(200);
    expect(Object.fromEntries(result.body.items.map((row: { id: string; schedule_conflicts: string[] }) =>
      [row.id, row.schedule_conflicts]))).toEqual({
      [missing]: ['missing_shift'], [dayOff]: ['day_off'], [both]: ['outside_shift', 'city_mismatch'],
      [unknownCity]: [], [inactive]: [],
    });
    expect(await call(path, { tenant: foreign })).toMatchObject({ status: 200, body: { items: [] } });
  });

  it('откатывает прикрепление ассистента, если автосмена присвоила бы чужой город известной записи', async () => {
    await seedShift(master, date, kaspiysk);
    await seedShift(assistant, date, null);
    await seedBooking({ id: assistant });
    const assignment = { assistant_id: assistant, master_id: master, work_date: date };
    expect(await call('/api/salons/schedule/assistants/all', { body: { items: [assignment] } }))
      .toMatchObject({ status: 409, body: { code: 'SCHEDULE_BOOKING_CONFLICT' } });
    expect((await pool.query(`SELECT city FROM salons.master_schedules WHERE master_id=$1`, [assistant])).rows).toEqual([{ city: null }]);
    expect((await pool.query(`SELECT 1 FROM salons.assistant_assignments WHERE company_id=$1`, [company])).rowCount).toBe(0);
    expect((await call(historyPath(assistant))).body.items).toEqual([]);
  });

  it.each(['смена', 'прикрепление'])('не перезаписывает чужую legacy-строку при конфликте уникального ключа: %s', async kind => {
    const foreign = randomUUID();
    const target = kind === 'смена' ? master : assistant;
    await pool.query(`INSERT INTO salons.master_schedules(company_id,master_id,work_date,is_day_off)
      VALUES($1,$2,$3,true)`, [foreign, target, date]);
    const result = kind === 'смена' ? await save(shift()) : await call('/api/salons/schedule/assistants/all', {
      body: { items: [{ assistant_id: assistant, master_id: master, work_date: date }] },
    });
    expect(result).toMatchObject({ status: 409, body: { code: 'SCHEDULE_CHANGED' } });
    expect((await pool.query(`SELECT company_id, is_day_off FROM salons.master_schedules WHERE master_id=$1`, [target])).rows)
      .toEqual([{ company_id: foreign, is_day_off: true }]);
    expect((await pool.query(`SELECT 1 FROM salons.assistant_assignments WHERE company_id=$1`, [company])).rowCount).toBe(0);
    expect((await call(historyPath(target))).body.items).toEqual([]);
  });

  it.each(['private', 'public', 'move'])('параллельная бронь (%s) первой удерживает строку мастера: смена получает 409', async (kind) => {
    await seedShift(master);
    const service = await seedService();
    const body = { master_id: master, service_ids: [service], starts_at: `${date}T10:00:00+03:00`, city: moscow,
      company_id: company, client_phone: '+79991112233', client_name: clientName, pd_consent: true };
    let booked: () => ReturnType<typeof call>;
    if (kind === 'move') {
      const id = await seedBooking({ id: assistant });
      await pool.query(`INSERT INTO bookings.booking_services(booking_id,service_id,service_name,price,duration_minutes)
        VALUES($1,$2,'Тестовая процедура',1000,60)`, [id, service]);
      booked = () => call(`/api/bookings/${id}`, { method: 'PATCH', body: { master_id: master } });
    } else {
      booked = () => call(kind === 'public' ? '/api/bookings/public/create' : '/api/bookings', { method: 'POST', body });
    }
    await testRace('bookings.bookings', booked, () => save({ work_date: date, is_day_off: true }),
      kind === 'move' ? 'UPDATE bookings.bookings SET' : 'INSERT INTO bookings.bookings', (a, b) => {
        expect(a.status).toBe(kind === 'move' ? 200 : 201);
        expect(b).toMatchObject({ status: 409, body: { code: 'SCHEDULE_BOOKING_CONFLICT' } });
      });
    expect((await call(historyPath(master))).body.items).toEqual([]);
    expect((await pool.query('SELECT is_day_off FROM salons.master_schedules WHERE master_id=$1', [master])).rows).toEqual([{ is_day_off: false }]);
    expect((await pool.query('SELECT master_id FROM bookings.bookings WHERE company_id=$1', [company])).rows).toEqual([{ master_id: master }]);
  });

  it('параллельное изменение графика первым удерживает мастера: новая бронь проверяет уже сохранённую смену', async () => {
    await seedShift(master);
    const service = await seedService();
    const booked = () => call('/api/bookings/public/create', { method: 'POST', body: { master_id: master, company_id: company,
      service_ids: [service], starts_at: `${date}T10:00:00+03:00`, city: moscow, client_phone: '+79991112233', client_name: clientName, pd_consent: true } });
    await testRace('salons.master_schedules', () => save(shift(date, moscow, '11:00')), booked,
      'INSERT INTO salons.master_schedules', (a, b) => {
        expect(a.status).toBe(200);
        expect(b).toMatchObject({ status: 400, body: { code: 'OUTSIDE_SCHEDULE' } });
      });
    expect((await call(historyPath(master))).body.items).toHaveLength(1);
    expect((await pool.query('SELECT 1 FROM bookings.bookings WHERE company_id=$1', [company])).rowCount).toBe(0);
  });
});
