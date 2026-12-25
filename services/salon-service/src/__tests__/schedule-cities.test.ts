import { beforeAll, afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import { Pool } from 'pg';
import { readFileSync } from 'node:fs';
import type { Server } from 'node:http';

// Только отдельная локальная тестовая БД: без URL интеграционные тесты не лезут в окружение приложения.
const enabled = !!process.env.SCHEDULE_TEST_DATABASE_URL;
vi.mock('../db', async () => {
  const { Pool } = await import('pg');
  return { pool: new Pool({ connectionString: process.env.SCHEDULE_TEST_DATABASE_URL }) };
});
vi.mock('../middleware', async (original) => {
  const actual = await original<typeof import('../middleware')>();
  return { ...actual, authenticate: (req: any, _res: any, next: any) => {
    req.auth = { company_id: '10000000-0000-4000-8000-000000000001', role: 'owner' }; next();
  } };
});
const company = '10000000-0000-4000-8000-000000000001';
const master = '20000000-0000-4000-8000-000000000001';
const assistant = '20000000-0000-4000-8000-000000000002';
const date = '2026-12-10';
let pool: Pool; let server: Server; let base: string;
async function call(path: string, body?: unknown) {
  const response = await fetch(base + path, body === undefined ? undefined : {
    method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() as any };
}
const shift = (city?: string | null, work_date = date) => ({ work_date, start_time: '10:00', end_time: '18:00', ...(city !== undefined ? { city } : {}) });

describe.skipIf(!enabled)('Города графика: PostgreSQL + HTTP', () => {
  beforeAll(async () => {
    const target = new URL(process.env.SCHEDULE_TEST_DATABASE_URL!);
    if (!['postgres:', 'postgresql:'].includes(target.protocol) || !['127.0.0.1', 'localhost'].includes(target.hostname)
      || target.search || target.hash || !((target.port === '55439' && target.pathname === '/samaya_cities_test')
        || (target.hostname === '127.0.0.1' && target.port === '55673' && target.pathname === '/samaya_schedule_cities_test'))) {
      throw new Error('Нужна отдельная локальная БД для тестов городов графика');
    }
    pool = new Pool({ connectionString: process.env.SCHEDULE_TEST_DATABASE_URL });
    expect((await pool.query('SELECT current_database() AS db, inet_server_port() AS port')).rows[0])
      .toEqual({ db: target.pathname.slice(1), port: Number(target.port) });
    await pool.query('DROP SCHEMA IF EXISTS salons CASCADE; DROP SCHEMA IF EXISTS bookings CASCADE; CREATE EXTENSION IF NOT EXISTS "uuid-ossp"; CREATE SCHEMA salons; CREATE SCHEMA bookings;');
    for (const filename of ['002_salons.sql', '003_bookings.sql', '032_time_blocks.sql', '049_assistant_assignments.sql']) {
      await pool.query(readFileSync(`../../database/migrations/${filename}`, 'utf8'));
    }
    await pool.query(`CREATE TABLE salons.schedule_templates (company_id uuid, start_time time, end_time time, is_default boolean, created_at timestamptz)`);
    await pool.query(`CREATE TABLE salons.company_profile (company_id uuid PRIMARY KEY, default_open time, default_close time, timezone text)`);
    const migration = '../../database/migrations/085_schedule_booking_cities.sql';
    await pool.query(readFileSync(migration, 'utf8'));
    await pool.query(readFileSync('../../database/migrations/097_schedule_audit.sql', 'utf8'));
    const { default: router } = await import('../routes/schedule');
    const { errorHandler } = await import('../middleware');
    const app = express(); app.use(express.json()); app.use('/schedule', router); app.use(errorHandler);
    server = app.listen(0); await new Promise<void>(resolve => server.once('listening', resolve));
    base = `http://127.0.0.1:${(server.address() as any).port}/schedule`;
  });
  beforeEach(async () => {
    await pool.query('TRUNCATE salons.masters CASCADE; TRUNCATE salons.services CASCADE');
    await pool.query(`INSERT INTO salons.masters(id, company_id, display_name) VALUES ($1,$3,'Врач'), ($2,$3,'Ассистент')`, [master, assistant, company]);
  });
  afterAll(async () => {
    if (server) await new Promise<void>(resolve => server.close(() => resolve()));
    if (pool) await pool.end();
    const db = await import('../db'); await db.pool.end();
  });

  it('часы организации для даты берёт из профиля компании, не из смены или шаблона', async () => {
    await pool.query(`INSERT INTO salons.company_profile VALUES ($1,'09:15','19:45') ON CONFLICT (company_id) DO UPDATE SET default_open='09:15', default_close='19:45'`, [company]);
    await pool.query(`INSERT INTO salons.company_profile VALUES ('10000000-0000-4000-8000-000000000099','07:00','23:00') ON CONFLICT DO NOTHING`);
    for (const work_date of ['2027-02-04', '2027-02-07']) {
      for (const city of ['Москва', 'Каспийск']) {
        expect(await call(`/organization-hours?date=${work_date}&city=${encodeURIComponent(city)}`)).toMatchObject({
          status: 200, body: { date: work_date, city, status: 'open', start_time: '09:15', end_time: '19:45', source: 'company_profile.daily' },
        });
      }
    }
    expect((await call('/organization-hours?date=2027-02-04&city=Самара')).status).toBe(400);
    expect((await call('/organization-hours?date=2027-02-30&city=Москва')).status).toBe(400);
    expect((await call('/organization-hours?date=2027-02-04')).status).toBe(400);
  });

  it('часы организации: отсутствующий профиль/часы и закрытый день не получают придуманный интервал', async () => {
    await pool.query('DELETE FROM salons.company_profile WHERE company_id=$1', [company]);
    const url = '/organization-hours?date=2027-02-04&city=Москва';
    expect(await call(url)).toMatchObject({ status: 200, body: { status: 'missing', start_time: null, end_time: null } });
    expect((await pool.query('SELECT count(*)::int AS n FROM salons.company_profile WHERE company_id=$1', [company])).rows[0].n).toBe(0);
    await pool.query(`INSERT INTO salons.company_profile VALUES ($1,null,'19:00')`, [company]);
    expect((await call(url)).body).toMatchObject({ status: 'missing', start_time: null, end_time: null });
    await pool.query(`UPDATE salons.company_profile SET default_open='00:00', default_close='00:00' WHERE company_id=$1`, [company]);
    expect((await call(url)).body).toMatchObject({ status: 'closed', start_time: null, end_time: null });
  });

  it('CAS: две одновременные смены одного города с expected=null не теряют первую', async () => {
    const gate = await pool.connect();
    const pending: ReturnType<typeof call>[] = [];
    async function waitForBlocked(n: number) {
      let waiting = 0;
      for (let attempt = 0; attempt < 200; attempt++) {
        const result = await pool.query(`SELECT count(*)::int AS n FROM pg_stat_activity
          WHERE datname = current_database() AND wait_event = 'advisory'`);
        waiting = result.rows[0].n;
        if (waiting === n) return;
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      expect(waiting).toBe(n);
    }
    try {
      await pool.query(`CREATE FUNCTION salons.cas_write_gate() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN PERFORM pg_advisory_xact_lock(76330); RETURN NEW; END $$;
        CREATE TRIGGER cas_write_gate BEFORE INSERT OR UPDATE ON salons.master_schedules
          FOR EACH ROW EXECUTE FUNCTION salons.cas_write_gate()`);
      await gate.query('BEGIN'); await gate.query('SELECT pg_advisory_xact_lock(76330)');
      pending.push(call(`/${master}`, { items: [{ ...shift('Москва'), expected: null }] }));
      await waitForBlocked(1);
      pending.push(call(`/${master}`, { items: [{ ...shift('Москва'), start_time: '11:00', expected: null }] }));
      await waitForBlocked(2);
      await gate.query('ROLLBACK');
      const results = await Promise.all(pending);
      expect(results.map(r => r.status)).toEqual([200, 409]);
      expect(results[1].body.code).toBe('SCHEDULE_CHANGED');
      expect((await call(`/${master}?from=${date}&to=${date}`)).body.items).toMatchObject([
        { city: 'Москва', start_time: '10:00:00', end_time: '18:00:00', is_day_off: false },
      ]);
    } finally {
      await gate.query('ROLLBACK'); gate.release(); await Promise.all(pending);
      await pool.query('DROP TRIGGER IF EXISTS cas_write_gate ON salons.master_schedules; DROP FUNCTION IF EXISTS salons.cas_write_gate()');
    }
  });

  it('CAS: устаревший снимок выходного даёт 409, неизвестный город остаётся null', async () => {
    const expected = { is_day_off: true, start_time: null, end_time: null, city: null };
    await call(`/${master}`, { items: [{ work_date: date, is_day_off: true }] });
    expect((await call(`/${master}?from=${date}&to=${date}`)).body.items[0]).toMatchObject(expected);
    // Другой администратор уже заменил выходной; старый снимок нельзя применить повторно.
    expect((await call(`/${master}`, { items: [{ ...shift(null), expected }] })).status).toBe(200);
    expect(await call(`/${master}`, { items: [{ ...shift(null), start_time: '11:00', expected }] })).toMatchObject({
      status: 409, body: { code: 'SCHEDULE_CHANGED' },
    });
    expect((await call(`/${master}?from=${date}&to=${date}`)).body.items[0]).toMatchObject({ city: null, start_time: '10:00:00' });
  });

  it('CAS: сравнивает каждое поле снимка, нормализует HH:mm и сохраняет legacy-контракт', async () => {
    await call(`/${master}`, { items: [shift(null)] });
    const expected = { is_day_off: false, start_time: '10:00', end_time: '18:00', city: null };
    for (const change of [{ is_day_off: true }, { start_time: '10:01' }, { end_time: '18:01' }, { city: 'Москва' }]) {
      expect(await call(`/${master}`, { items: [{ ...shift(null), expected: { ...expected, ...change } }] })).toMatchObject({
        status: 409, body: { code: 'SCHEDULE_CHANGED' },
      });
    }
    expect((await call(`/${master}`, { items: [{ ...shift(null), start_time: '11:00', expected }] })).status).toBe(200);
    // Без expected старый клиент всё ещё может явно изменить часы.
    expect((await call(`/${master}`, { items: [shift(null)] })).status).toBe(200);
    expect((await call(`/${master}`, { items: [{ ...shift(null), expected: null }] })).status).toBe(409);
    expect((await call(`/${assistant}`, { items: [{ ...shift(null), expected }] })).status).toBe(409);
  });

  it('CAS: строго валидирует полный снимок без молчаливых defaults', async () => {
    const snapshot = { is_day_off: true, start_time: null, end_time: null, city: null };
    const invalid: unknown[] = [{}, [], false, 'absent', { ...snapshot, city: 'Самара' },
      { ...snapshot, start_time: '25:00' }, { ...snapshot, end_time: '18:61:00' },
      { ...snapshot, extra: true }];
    for (const key of Object.keys(snapshot)) {
      const partial: Record<string, unknown> = { ...snapshot }; delete partial[key]; invalid.push(partial);
    }
    for (const expected of invalid) {
      expect((await call(`/${master}`, { items: [{ ...shift('Москва'), expected }] })).status).toBe(400);
    }
    expect((await pool.query('SELECT count(*)::int AS n FROM salons.master_schedules')).rows[0].n).toBe(0);
  });

  it('CAS: проверяет все даты до любого write, а не только откатывает первую', async () => {
    // Sequence не откатывается: ловит даже INSERT, который транзакция потом отменила.
    await pool.query(`CREATE SEQUENCE salons.cas_write_count;
      CREATE FUNCTION salons.cas_count_write() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN PERFORM nextval('salons.cas_write_count'); RETURN NEW; END $$;
      CREATE TRIGGER cas_count_write BEFORE INSERT OR UPDATE ON salons.master_schedules
        FOR EACH ROW EXECUTE FUNCTION salons.cas_count_write()`);
    try {
      const expected = { is_day_off: true, start_time: null, end_time: null, city: null };
      expect(await call(`/${master}`, { items: [
        { ...shift('Москва'), expected: null },
        { ...shift('Москва', '2026-12-11'), expected },
      ] })).toMatchObject({ status: 409, body: { code: 'SCHEDULE_CHANGED' } });
      expect((await pool.query('SELECT is_called FROM salons.cas_write_count')).rows[0].is_called).toBe(false);
      expect((await pool.query('SELECT count(*)::int AS n FROM salons.master_schedules')).rows[0].n).toBe(0);
    } finally {
      await pool.query('DROP TRIGGER cas_count_write ON salons.master_schedules; DROP FUNCTION salons.cas_count_write(); DROP SEQUENCE salons.cas_write_count');
    }
  });

  it('сохраняет город в смене и возвращает его для раскраски табеля', async () => {
    expect((await call(`/${master}`, { items: [shift('Москва')] })).status).toBe(200);
    const result = await call(`/${master}?from=${date}&to=${date}`);
    expect(result.body.items[0].city).toBe('Москва');
  });
  it('фильтр города точный, legacy остаётся null, пропуск city не очищает смену', async () => {
    await call(`/${master}`, { items: [shift('Москва'), shift('Каспийск', '2026-12-11'), shift(undefined, '2026-12-12')] });
    const query = `/${master}?from=${date}&to=2026-12-12`;
    expect((await call(query + '&city=Москва')).body.items.map((i: any) => i.work_date)).toEqual([date]);
    expect((await call(query + '&city=Каспийск')).body.items).toHaveLength(1);
    expect((await call(query)).body.items.at(-1).city).toBeNull();
    await call(`/${master}`, { items: [shift()] });
    expect((await call(query)).body.items[0].city).toBe('Москва');
    expect((await call(query + '&city=Самара')).status).toBe(400);
    expect((await call(`/${master}`, { items: [shift('Самара')] })).status).toBe(400);
    await call(`/${master}`, { items: [shift(null)] });
    expect((await call(query)).body.items[0].city).toBeNull();
  });
  it('процедуры доступны только по рабочим датам и городу, не по выходным', async () => {
    const service = '30000000-0000-4000-8000-000000000001';
    await pool.query(`INSERT INTO salons.services(id,company_id,name) VALUES ($1,$2,'Процедура');`, [service, company]);
    await pool.query(`INSERT INTO salons.master_services(master_id,service_id) VALUES ($1,$2)`, [master, service]);
    await call(`/${master}`, { items: [shift('Москва'), { work_date: '2026-12-11', city: 'Москва', is_day_off: true }] });
    expect((await call(`/services?work_date=${date}&city=Москва`)).body.items).toMatchObject([{ id: service }]);
    expect((await call(`/services?work_date=${date}&city=Каспийск`)).body.items).toEqual([]);
    expect((await call('/services?work_date=2026-12-11&city=Москва')).body.items).toEqual([]);
    expect((await call('/services?work_date=2026-12-12')).body.items).toEqual([]);
    expect((await call(`/services?work_date=${date}&city=Самара`)).status).toBe(400);
  });
  it('прикрепление наследует город врача, фильтруется и не стирается из другого города', async () => {
    await call(`/${master}`, { items: [shift('Москва')] });
    const item = { work_date: date, master_id: master, assistant_id: assistant };
    expect((await call('/assistants/all', { items: [item] })).status).toBe(200);
    const assigned = await call(`/assistants/all?from=${date}&to=${date}&city=Москва`);
    expect(assigned.body.items[0].city).toBe('Москва');
    expect((await call(`/${assistant}?from=${date}&to=${date}`)).body.items[0].city).toBe('Москва');
    expect((await call('/assistants/all', { items: [{ ...item, city: 'Каспийск' }] })).status).toBe(409);
    expect((await call(`/assistants/all?from=${date}&to=${date}&city=Каспийск`)).body.items).toEqual([]);
    await call('/assistants/all', { items: [{ work_date: date, assistant_id: assistant, city: 'Каспийск' }] });
    expect((await call(`/assistants/all?from=${date}&to=${date}`)).body.items).toHaveLength(1);
    await call('/assistants/all', { items: [{ work_date: date, assistant_id: assistant, city: 'Москва' }] });
    expect((await call(`/assistants/all?from=${date}&to=${date}`)).body.items).toEqual([]);
  });
  it('смена с прикреплением не может потерять город и разойтись с табелем ассистента', async () => {
    await call(`/${master}`, { items: [shift('Москва')] });
    await call('/assistants/all', { items: [{ work_date: date, master_id: master, assistant_id: assistant }] });
    expect((await call(`/${master}`, { items: [shift(null)] })).status).toBe(409);
    expect((await call(`/${assistant}`, { items: [shift(null)] })).status).toBe(409);
  });
  it('legacy-прикрепление без города проверяет связанную смену с обеих сторон', async () => {
    expect((await call('/assistants/all', { items: [{ work_date: date, master_id: master, assistant_id: assistant }] })).status).toBe(200);
    expect((await call(`/${master}`, { items: [shift('Москва')] })).status).toBe(200);
    expect(await call(`/${assistant}`, { items: [shift('Каспийск')] })).toMatchObject({
      status: 409, body: { code: 'SCHEDULE_CITY_CONFLICT' },
    });
    expect((await pool.query('SELECT city FROM salons.assistant_assignments')).rows).toEqual([{ city: null }]);
    expect((await call(`/${assistant}?from=${date}&to=${date}`)).body.items[0].city).toBeNull();

    await pool.query('UPDATE salons.master_schedules SET city = NULL');
    expect((await call(`/${assistant}`, { items: [shift('Каспийск')] })).status).toBe(200);
    expect((await call(`/${master}`, { items: [shift('Москва')] })).status).toBe(409);
  });
  it('параллельные города связанных legacy-смен проверяются атомарно', async () => {
    await call('/assistants/all', { items: [{ work_date: date, master_id: master, assistant_id: assistant }] });
    const gate = await pool.connect();
    let pending: ReturnType<typeof call>[] = [];
    try {
      // Шлюз задерживает запись ПОСЛЕ проверки: без общего lock оба запроса
      // увидят NULL у связанной смены и сохранят несовместимые города.
      await pool.query(`CREATE FUNCTION salons.city_write_gate() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
          IF NEW.city IS NOT NULL THEN PERFORM pg_advisory_xact_lock(76329); END IF;
          RETURN NEW;
        END $$;
        CREATE TRIGGER city_write_gate BEFORE INSERT OR UPDATE ON salons.master_schedules
          FOR EACH ROW EXECUTE FUNCTION salons.city_write_gate()`);
      await gate.query('BEGIN');
      await gate.query('SELECT pg_advisory_xact_lock(76329)');
      pending = [
        call(`/${master}`, { items: [shift('Москва')] }),
        call(`/${assistant}`, { items: [shift('Каспийск')] }),
      ];
      let waiting = 0;
      for (let attempt = 0; attempt < 100; attempt++) {
        const result = await pool.query(`SELECT count(*)::int AS n FROM pg_stat_activity
          WHERE datname = current_database() AND wait_event = 'advisory'`);
        waiting = result.rows[0].n;
        if (waiting >= 2) break;
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      expect(waiting).toBe(2);
      await gate.query('ROLLBACK');
      const results = await Promise.all(pending);
      expect(results.map(r => r.status).sort()).toEqual([200, 409]);
      expect(results.find(r => r.status === 409)?.body.code).toBe('SCHEDULE_CITY_CONFLICT');
      const shifts = await pool.query('SELECT city FROM salons.master_schedules WHERE city IS NOT NULL');
      expect(shifts.rows).toHaveLength(1);
      expect((await pool.query('SELECT city FROM salons.assistant_assignments')).rows).toEqual([{ city: null }]);
    } finally {
      await gate.query('ROLLBACK');
      gate.release();
      await Promise.all(pending);
      await pool.query('DROP TRIGGER IF EXISTS city_write_gate ON salons.master_schedules; DROP FUNCTION IF EXISTS salons.city_write_gate()');
    }
  });
  it('параллельное прикрепление и чужой город ассистента сериализуются', async () => {
    await call(`/${master}`, { items: [shift('Москва')] });
    const results = await Promise.all([
      call('/assistants/all', { items: [{ work_date: date, master_id: master, assistant_id: assistant }] }),
      call(`/${assistant}`, { items: [shift('Каспийск')] }),
    ]);
    expect(results.map(r => r.status).sort()).toEqual([200, 409]);
  });
  it('nullable-колонки не имеют DEFAULT и отклоняют посторонний город на уровне БД', async () => {
    const columns = await pool.query(`SELECT table_schema,table_name,is_nullable,column_default
      FROM information_schema.columns WHERE column_name='city' AND
      (table_schema,table_name) IN (('salons','master_schedules'),('salons','assistant_assignments'),('bookings','bookings'),('bookings','time_blocks'))`);
    expect(columns.rows).toHaveLength(4);
    for (const c of columns.rows) expect(c).toMatchObject({ is_nullable: 'YES', column_default: null });
    await expect(pool.query(`INSERT INTO salons.master_schedules(company_id,master_id,work_date,is_day_off,city)
      VALUES ($1,$2,$3,true,'Самара')`, [company, master, date])).rejects.toMatchObject({ code: '23514' });
  });
  it('параллельные города одного мастера не перезаписывают друг друга, bulk откатывается', async () => {
    const results = await Promise.all(['Москва', 'Каспийск'].map(city => call(`/${master}`, { items: [shift(city)] })));
    expect(results.map(r => r.status).sort()).toEqual([200, 409]);
    const current = (await call(`/${master}?from=${date}&to=${date}`)).body.items[0].city;
    const other = current === 'Москва' ? 'Каспийск' : 'Москва';
    const result = await call(`/${master}`, { items: [shift(other, '2026-12-11'), shift(other)] });
    expect(result).toMatchObject({ status: 409, body: { code: 'SCHEDULE_CITY_CONFLICT' } });
    expect((await pool.query('SELECT count(*)::int AS n FROM salons.master_schedules')).rows[0].n).toBe(1);
  });
});
