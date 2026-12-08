import { beforeAll, afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import { Pool } from 'pg';
import { SignJWT } from 'jose';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { Server } from 'node:http';

// Собственный кластер: не трогаем ни общий Contour, ни старую БД city-тестов.
const enabled = !!process.env.DOCTOR_SHIFT_TEST_DATABASE_URL;
vi.mock('../db', async () => {
  const { Pool } = await import('pg');
  return { pool: new Pool({ connectionString: process.env.DOCTOR_SHIFT_TEST_DATABASE_URL }) };
});
const company = '10000000-0000-4000-8000-000000000001';
const foreignCompany = '10000000-0000-4000-8000-000000000099';
const doctor = '20000000-0000-4000-8000-000000000001';
const assistant = '20000000-0000-4000-8000-000000000002';
const foreign = '20000000-0000-4000-8000-000000000099';
const date = '2027-02-04';
const shift = { work_date: date, city: 'Москва', start_time: '09:15', end_time: '19:45', is_day_off: false };
const pair = { work_date: date, master_id: doctor, assistant_id: assistant, city: 'Москва' };
let pool: Pool, server: Server, base: string, owner: string, admin: string, master: string;
async function call(path: string, body?: unknown, token: string | null = owner) {
  const response = await fetch(base + path, {
    method: body === undefined ? 'GET' : 'PUT',
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: response.status, body: await response.json() as any };
}
const assignments = () => call(`/assistants/all?from=${date}&to=${date}`);
const schedule = () => call(`/${doctor}?from=${date}&to=${date}`);

describe.skipIf(!enabled)('Необязательный ассистент: настоящий HTTP, JWT и отдельный PostgreSQL', () => {
  beforeAll(async () => {
    const target = new URL(process.env.DOCTOR_SHIFT_TEST_DATABASE_URL!);
    if (!['127.0.0.1', 'localhost'].includes(target.hostname) || target.port !== '57439'
      || target.pathname !== '/samaya_doctor_shift_test') throw new Error('Только собственная БД samaya_doctor_shift_test на 57439');
    process.env.DATABASE_URL = process.env.DOCTOR_SHIFT_TEST_DATABASE_URL;
    process.env.JWT_SECRET = randomBytes(48).toString('hex');
    pool = new Pool({ connectionString: process.env.DOCTOR_SHIFT_TEST_DATABASE_URL });
    await pool.query('DROP SCHEMA IF EXISTS salons CASCADE; DROP SCHEMA IF EXISTS bookings CASCADE; CREATE EXTENSION IF NOT EXISTS "uuid-ossp"; CREATE SCHEMA salons; CREATE SCHEMA bookings');
    for (const file of ['002_salons.sql', '003_bookings.sql', '032_time_blocks.sql', '049_assistant_assignments.sql', '085_schedule_booking_cities.sql']) {
      await pool.query(readFileSync(`../../database/migrations/${file}`, 'utf8'));
    }
    await pool.query('CREATE TABLE salons.schedule_templates (company_id uuid, start_time time, end_time time, is_default boolean, created_at timestamptz)');
    const { default: router } = await import('../routes/schedule');
    const { errorHandler } = await import('../middleware');
    const app = express(); app.use(express.json()); app.use('/schedule', router); app.use(errorHandler);
    server = app.listen(0); await new Promise<void>(resolve => server.once('listening', resolve));
    base = `http://127.0.0.1:${(server.address() as any).port}/schedule`;
    async function token(role: string) {
      return new SignJWT({ company_id: company, role, type: 'access' }).setProtectedHeader({ alg: 'HS256' })
        .setSubject('test-user').setExpirationTime('1h').sign(new TextEncoder().encode(process.env.JWT_SECRET));
    }
    [owner, admin, master] = await Promise.all(['owner', 'admin', 'master'].map(token));
  });
  beforeEach(async () => {
    await pool.query('TRUNCATE salons.masters CASCADE');
    await pool.query(`INSERT INTO salons.masters(id, company_id, display_name) VALUES ($1,$4,'Врач'),($2,$4,'Ассистент'),($3,$5,'Чужой')`, [doctor, assistant, foreign, company, foreignCompany]);
  });
  afterAll(async () => {
    if (server) await new Promise<void>(resolve => server.close(() => resolve()));
    if (pool) { await pool.end(); const db = await import('../db'); await db.pool.end(); }
  });

  it('сохраняет смену без пары, позже прикрепляет и не стирает при правке часов', async () => {
    expect((await call(`/${doctor}`, { items: [{ ...shift, expected: null }] })).status).toBe(200);
    expect((await schedule()).body.items).toMatchObject([{ ...shift, start_time: '09:15:00', end_time: '19:45:00' }]);
    expect((await assignments()).body.items).toEqual([]);
    expect((await call('/assistants/all', { items: [pair] })).status).toBe(200);
    expect((await assignments()).body.items).toMatchObject([pair]);
    expect((await call(`/${doctor}`, { items: [{ ...shift, end_time: '20:00' }] })).status).toBe(200);
    expect((await assignments()).body.items).toMatchObject([pair]);
    expect((await schedule()).body.items[0].end_time).toBe('20:00:00');
    expect((await call('/assistants/all', { items: [{ ...pair, assistant_id: null }] })).status).toBe(200);
    expect((await assignments()).body.items).toEqual([]);
    expect((await schedule()).body.items[0].end_time).toBe('20:00:00');
  });

  it('без авторизации/с неверным JWT не сохраняет ни смену, ни прикрепление', async () => {
    for (const token of [null, 'invalid']) for (const [path, item] of [[`/${doctor}`, shift], ['/assistants/all', pair]] as const) {
      expect((await call(path, { items: [item] }, token)).status).toBe(401);
    }
    expect((await assignments()).body.items).toEqual([]);
    expect((await schedule()).body.items).toEqual([]);
  });

  it('сохраняет ролевую границу: master запрещён, admin разрешён', async () => {
    expect((await call(`/${doctor}`, { items: [shift] }, master)).status).toBe(403);
    expect((await call('/assistants/all', { items: [pair] }, master)).status).toBe(403);
    expect((await call(`/${doctor}`, { items: [shift] }, admin)).status).toBe(200);
    expect((await call('/assistants/all', { items: [pair] }, admin)).status).toBe(200);
  });

  it('сохраняет tenant-проверки врача и указанного ассистента', async () => {
    expect((await call(`/${foreign}`, { items: [shift] })).status).toBe(404);
    expect((await call('/assistants/all', { items: [{ ...pair, assistant_id: foreign }] })).status).toBe(404);
    expect((await call('/assistants/all', { items: [{ ...pair, master_id: foreign }] })).status).toBe(404);
    expect((await assignments()).body.items).toEqual([]);
  });

  it('сохраняет проверку города и запрет прикрепления к самому себе', async () => {
    await call(`/${doctor}`, { items: [shift] });
    await call(`/${assistant}`, { items: [{ ...shift, city: 'Каспийск' }] });
    expect(await call('/assistants/all', { items: [pair] })).toMatchObject({ status: 409, body: { code: 'SCHEDULE_CITY_CONFLICT' } });
    expect((await call('/assistants/all', { items: [{ ...pair, assistant_id: doctor }] })).status).toBe(400);
    expect((await call('/assistants/all', { items: [{ ...pair, city: 'Самара' }] })).status).toBe(400);
    expect((await call('/assistants/all', { items: [{ ...pair, assistant_id: '' }] })).status).toBe(400);
    expect((await assignments()).body.items).toEqual([]);
  });

  it('сохраняет CAS существующих смен и выходных, не создавая пару автоматически', async () => {
    await call(`/${doctor}`, { items: [{ work_date: date, is_day_off: true, city: 'Москва' }] });
    expect((await call(`/${doctor}`, { items: [{ ...shift, expected: null }] })).status).toBe(409);
    expect((await schedule()).body.items[0].is_day_off).toBe(true);
    expect((await assignments()).body.items).toEqual([]);
  });
});
