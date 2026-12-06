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
    if (!['127.0.0.1', 'localhost'].includes(target.hostname) || target.port !== '55439' || target.pathname !== '/samaya_cities_test') {
      throw new Error('Нужна отдельная локальная БД samaya_cities_test на порту 55439');
    }
    pool = new Pool({ connectionString: process.env.SCHEDULE_TEST_DATABASE_URL });
    await pool.query('DROP SCHEMA IF EXISTS salons CASCADE; DROP SCHEMA IF EXISTS bookings CASCADE; CREATE EXTENSION IF NOT EXISTS "uuid-ossp"; CREATE SCHEMA salons; CREATE SCHEMA bookings;');
    for (const filename of ['002_salons.sql', '003_bookings.sql', '032_time_blocks.sql', '049_assistant_assignments.sql']) {
      await pool.query(readFileSync(`../../database/migrations/${filename}`, 'utf8'));
    }
    await pool.query(`CREATE TABLE salons.schedule_templates (company_id uuid, start_time time, end_time time, is_default boolean, created_at timestamptz)`);
    const migration = '../../database/migrations/085_schedule_booking_cities.sql';
    await pool.query(readFileSync(migration, 'utf8'));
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
