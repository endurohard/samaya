import { beforeAll, afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import { Pool } from 'pg';
import { existsSync, readFileSync } from 'node:fs';
import type { Server } from 'node:http';
import { SignJWT } from 'jose';

const enabled = !!process.env.STAFF_CITIES_TEST_DATABASE_URL;
vi.mock('../db', async () => {
  const { Pool } = await import('pg');
  return { pool: new Pool({ connectionString: process.env.STAFF_CITIES_TEST_DATABASE_URL }) };
});
const company = '10000000-0000-4000-8000-000000000001';
const otherCompany = '10000000-0000-4000-8000-000000000002';
const master = '20000000-0000-4000-8000-000000000001';
const migration = '../../database/migrations/091_staff_work_cities.sql';
let pool: Pool; let server: Server; let base: string;
async function token(role = 'owner', company_id = company) {
  return new SignJWT({ type: 'access', role, company_id }).setProtectedHeader({ alg: 'HS256' })
    .setSubject('30000000-0000-4000-8000-000000000001').setExpirationTime('5m')
    .sign(new TextEncoder().encode(process.env.JWT_SECRET!));
}
async function call(path = '', method = 'GET', body?: unknown, auth?: string | null) {
  const response = await fetch(base + path, { method, headers: {
    'content-type': 'application/json', ...(auth === null ? {} : { authorization: `Bearer ${auth ?? await token()}` }),
  }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: response.status, body: await response.json() as any };
}

describe.skipIf(!enabled)('Города сотрудника: PostgreSQL + HTTP + настоящий JWT', () => {
  beforeAll(async () => {
    const target = new URL(process.env.STAFF_CITIES_TEST_DATABASE_URL!);
    if (target.hostname !== '127.0.0.1' || target.port !== '55629' || target.pathname !== '/samaya_staff_cities_test') {
      throw new Error('Только собственная локальная БД samaya_staff_cities_test на 127.0.0.1:55629');
    }
    pool = new Pool({ connectionString: target.toString() });
    await pool.query('DROP SCHEMA IF EXISTS salons CASCADE; CREATE SCHEMA salons; CREATE EXTENSION IF NOT EXISTS "uuid-ossp"; CREATE EXTENSION IF NOT EXISTS citext');
    for (const filename of ['002_salons.sql', '009_masters_card.sql', '021_master_commission_pool.sql']) {
      await pool.query(readFileSync(`../../database/migrations/${filename}`, 'utf8'));
    }
    await pool.query(`INSERT INTO salons.masters(id, company_id, display_name, notes) VALUES ($1,$2,'Сотрудник','Не менять')`, [master, company]);
    if (existsSync(migration)) await pool.query(readFileSync(migration, 'utf8'));
    const { default: router } = await import('../routes/masters');
    const { errorHandler } = await import('../middleware');
    const app = express(); app.use(express.json()); app.use('/api/salons/masters', router); app.use(errorHandler);
    server = app.listen(0, '127.0.0.1'); await new Promise<void>(resolve => server.once('listening', resolve));
    base = `http://127.0.0.1:${(server.address() as any).port}/api/salons/masters`;
  });
  beforeEach(async () => {
    await pool.query('TRUNCATE salons.masters CASCADE');
    await pool.query(`INSERT INTO salons.masters(id, company_id, display_name, notes) VALUES ($1,$2,'Сотрудник','Не менять')`, [master, company]);
  });
  afterAll(async () => {
    if (server) await new Promise<void>(resolve => server.close(() => resolve()));
    if (pool) await pool.end();
    const db = await import('../db'); await db.pool.end();
  });

  it('PATCH меняет города, отсутствие сохраняет, null очищает; прочие поля и услуги не меняются', async () => {
    await pool.query(`INSERT INTO salons.services(id,company_id,name) VALUES ('40000000-0000-4000-8000-000000000001',$1,'Услуга') ON CONFLICT DO NOTHING`, [company]);
    await pool.query(`INSERT INTO salons.master_services(master_id, service_id) VALUES ($1,'40000000-0000-4000-8000-000000000001')`, [master]);
    const before = (await call(`/${master}`)).body;
    for (const work_cities of [['Москва'], ['Каспийск','Москва'], null]) {
      expect(await call(`/${master}`, 'PATCH', { work_cities })).toMatchObject({ status: 200, body: { work_cities } });
      const after = (await call(`/${master}`)).body;
      expect(after).toEqual({ ...before, updated_at: after.updated_at, work_cities });
      expect(await call(`/${master}`, 'PATCH', { notes: 'Новая заметка' })).toMatchObject({ status: 200, body: { work_cities } });
      expect((await call(`/${master}`)).body.work_cities).toEqual(work_cities);
      await call(`/${master}`, 'PATCH', { notes: before.notes });
    }
  });

  it('отклоняет invalid array до записи и не меняет прочие поля', async () => {
    const before = (await call(`/${master}`)).body;
    for (const work_cities of [[], ['Москва','Москва'], ['Москва','Каспийск','Москва'], ['Самара'], ['москва'], [' Москва'], [null], [['Москва']], 'Москва', {}, 1, false]) {
      expect((await call('', 'POST', { display_name: 'Нельзя создать', work_cities })).status).toBe(400);
      expect((await call(`/${master}`, 'PATCH', { work_cities, notes: 'Нельзя изменить' })).status).toBe(400);
      expect((await call(`/${master}`)).body).toEqual(before);
    }
    expect((await call()).body.items).toHaveLength(1);
  });

  it('JWT, owner/admin и tenant scope остаются прежними', async () => {
    for (const path of ['', `/${master}`]) expect((await call(path, 'GET', undefined, null)).status).toBe(401);
    expect((await call('', 'POST', { display_name: 'Нет', work_cities: ['Москва'] }, null)).status).toBe(401);
    expect((await call(`/${master}`, 'PATCH', { work_cities: ['Москва'] }, 'bad-token')).status).toBe(401);
    for (const role of ['master', 'manager', 'receptionist']) {
      const auth = await token(role);
      expect((await call('', 'POST', { display_name: 'Нет', work_cities: ['Москва'] }, auth)).status).toBe(403);
      expect((await call(`/${master}`, 'PATCH', { work_cities: ['Москва'] }, auth)).status).toBe(403);
    }
    const foreign = await token('owner', otherCompany);
    expect((await call('', 'GET', undefined, foreign)).body.items).toEqual([]);
    expect((await call(`/${master}`, 'GET', undefined, foreign)).status).toBe(404);
    expect((await call(`/${master}`, 'PATCH', { work_cities: ['Москва'] }, foreign)).status).toBe(404);
    expect((await call(`/${master}`)).body.work_cities).toBeNull();
    for (const role of ['owner','admin']) {
      const auth = await token(role);
      expect((await call(`/${master}`, 'PATCH', { work_cities: ['Каспийск'] }, auth)).status).toBe(200);
      expect((await call('', 'POST', { display_name: 'Да', work_cities: ['Москва'] }, auth)).status).toBe(201);
    }
  });

  it('GET списка и карточки возвращают точные города, legacy возвращается null', async () => {
    expect(await call(`/${master}`)).toMatchObject({ status: 200, body: { work_cities: null } });
    await pool.query('UPDATE salons.masters SET work_cities=$1 WHERE id=$2', [['Каспийск','Москва'], master]);
    expect(await call(`/${master}`)).toMatchObject({ status: 200, body: { work_cities: ['Каспийск','Москва'], notes: 'Не менять' } });
    expect(await call()).toMatchObject({ status: 200, body: { items: [{ id: master, work_cities: ['Каспийск','Москва'] }] } });
  });

  it('POST сохраняет один/оба города и явный null, отсутствие поля остаётся legacy', async () => {
    for (const work_cities of [['Москва'], ['Каспийск'], ['Москва','Каспийск'], ['Каспийск','Москва'], null, undefined]) {
      const created = await call('', 'POST', { display_name: 'Новый', phone: '+79990000000', notes: 'Заметка', ...(work_cities === undefined ? {} : { work_cities }) });
      expect(created).toMatchObject({ status: 201, body: { work_cities: work_cities ?? null, display_name: 'Новый', phone: '+79990000000', notes: 'Заметка' } });
      expect((await pool.query('SELECT work_cities FROM salons.masters WHERE id=$1', [created.body.id])).rows[0].work_cities).toEqual(work_cities ?? null);
    }
  });

  it('миграция добавляет nullable legacy без backfill и повторный запуск сохраняет данные', async () => {
    const columns = await pool.query(`SELECT column_name, is_nullable, data_type FROM information_schema.columns WHERE table_schema='salons' AND table_name='masters' AND column_name='work_cities'`);
    expect(columns.rows).toEqual([{ column_name: 'work_cities', is_nullable: 'YES', data_type: 'ARRAY' }]);
    expect((await pool.query('SELECT work_cities FROM salons.masters WHERE id=$1', [master])).rows[0].work_cities).toBeNull();
    await pool.query('UPDATE salons.masters SET work_cities=$1 WHERE id=$2', [['Москва', 'Каспийск'], master]);
    await pool.query(readFileSync(migration, 'utf8'));
    expect((await pool.query('SELECT work_cities, notes FROM salons.masters WHERE id=$1', [master])).rows[0]).toEqual({ work_cities: ['Москва', 'Каспийск'], notes: 'Не менять' });
    for (const value of [[], ['Москва','Москва'], ['Самара'], [null], ['Москва',null], [['Москва']]]) {
      await expect(pool.query('UPDATE salons.masters SET work_cities=$1::text[] WHERE id=$2', [value, master])).rejects.toMatchObject({ code: '23514' });
    }
    for (const value of [null, ['Москва'], ['Каспийск'], ['Москва','Каспийск'], ['Каспийск','Москва']]) {
      await pool.query('UPDATE salons.masters SET work_cities=$1 WHERE id=$2', [value, master]);
    }
  });
});
