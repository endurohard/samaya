import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import express from 'express';
import type { Server } from 'node:http';
import { SignJWT } from 'jose';
import router from '../clients.routes';
import { errorHandler } from '../middleware';

let server: Server;
let base: string;
let token: string;

// Отдельная база задаётся явно: обычный npm test никогда не трогает продакшен.
vi.mock('../db', async () => {
  const { Pool } = await import('pg');
  return { pool: new Pool({ connectionString: process.env.SAMAYA_TEST_DATABASE_URL || 'postgres://localhost/test' }) };
});
import { pool } from '../db';
import { listClients } from '../clients.service';

const companyId = randomUUID();
const otherCompanyId = randomUUID();
const names = ['Амина', 'амина Иванова', 'Иванова Амина', 'Марина', 'Анна', 'А_%\\'];
let safeDatabase = false;

describe.skipIf(!process.env.SAMAYA_TEST_DATABASE_URL)('Поиск клиентов: настоящий PostgreSQL', () => {
  beforeAll(async () => {
    const target = new URL(process.env.SAMAYA_TEST_DATABASE_URL!);
    const allowedDatabase = (target.port === '55436' && ['/postgres', '/samaya_release_test'].includes(target.pathname))
      || (target.port === '55447' && target.pathname === '/samaya_client_search_test');
    if (!['127.0.0.1', 'localhost'].includes(target.hostname) || !allowedDatabase) {
      throw new Error('Нужна явно выделенная локальная тестовая БД (55436 release либо 55447 client_search)');
    }
    safeDatabase = true;
    for (const [i, name] of names.entries()) {
      await pool.query('INSERT INTO clients.clients(company_id, phone, full_name) VALUES($1,$2,$3)', [companyId, `7999000000${i}`, name]);
    }
    await pool.query('INSERT INTO clients.clients(company_id, phone, full_name) VALUES($1,$2,$3)', [otherCompanyId, '79990000009', 'Амина чужая']);
    token = await new SignJWT({ company_id: companyId, role: 'owner', type: 'access' })
      .setProtectedHeader({ alg: 'HS256' }).setSubject(randomUUID()).setExpirationTime('5m')
      .sign(new TextEncoder().encode(process.env.JWT_SECRET));
    const app = express();
    app.use('/api/clients', router);
    app.use(errorHandler);
    server = app.listen(0, '127.0.0.1');
    await new Promise<void>(resolve => server.once('listening', resolve));
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  });
  afterAll(async () => {
    if (server) await new Promise<void>((resolve, reject) => server.close(err => err ? reject(err) : resolve()));
    if (safeDatabase) await pool.query('DELETE FROM clients.clients WHERE company_id=ANY($1::uuid[])', [[companyId, otherCompanyId]]);
    await pool.end();
  });

  const search = (term: string, limit = 50, offset = 0) => listClients({ companyId, segment: 'all', search: term, limit, offset });
  const httpSearch = async (term: string, extra = '') => {
    const response = await fetch(`${base}/api/clients?segment=all&limit=10&search=${encodeURIComponent(term)}${extra}`, {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(response.status).toBe(200);
    return response.json();
  };

  it('HTTP: первая буква и смешанный регистр работают с настоящей locale', async () => {
    const locale = await pool.query("SELECT datctype FROM pg_database WHERE datname=current_database()");
    expect(locale.rows[0].datctype).toMatch(/^en_US\.(utf8|UTF-8)$/);
    expect((await pool.query("SELECT 'а' ILIKE 'А' AS a, 'ё' ILIKE 'Ё' AS yo")).rows[0]).toEqual({ a: true, yo: true });
    expect((await httpSearch('а')).total).toBe(5);
    expect((await httpSearch('А')).total).toBe(5);
    expect((await httpSearch('аМи')).total).toBe(3);
  });

  it('HTTP: части ФИО задаются в любом порядке и как префиксы', async () => {
    const found = await httpSearch('аМ иВ');
    expect(found.total).toBe(2);
    expect(found.items.map((c: { full_name: string }) => c.full_name).sort()).toEqual(['амина Иванова', 'Иванова Амина'].sort());
  });

  it('HTTP: телефон с +7, 8, пробелами и скобками, а также фрагментом', async () => {
    for (const term of ['+7 (999) 000-00-02', '8 999 000 00 02', '9990000002', '000002']) {
      const found = await httpSearch(term);
      expect(found.total, term).toBe(1);
      expect(found.items[0].full_name).toBe('Иванова Амина');
    }
  });

  it('одинаково находит а/А в начале имени, но не внутри Марина и не чужую компанию', async () => {
    const lower = await search('а');
    const upper = await search('А');
    expect(lower.total).toBe(5);
    expect(upper.total).toBe(5);
    expect(lower.items.map(c => c.full_name)).toEqual(upper.items.map(c => c.full_name));
    expect(lower.items.some(c => c.full_name === 'Марина')).toBe(false);
  });
  it('сужает выбор по следующим буквам и находит имя после фамилии', async () => {
    const found = await search('ам');
    expect(found.total).toBe(3);
    expect(found.items.map(c => c.full_name)).toContain('Иванова Амина');
  });
  it('сохраняет total и пагинацию', async () => {
    const first = await search('ам', 1, 0);
    const second = await search('ам', 1, 1);
    expect(first.total).toBe(3);
    expect(second.total).toBe(3);
    expect(first.items).toHaveLength(1);
    expect(first.items[0].id).not.toBe(second.items[0].id);
  });
  it('считает спецсимволы буквальными и не расширяет поиск', async () => {
    const found = await search('А_%\\');
    expect(found.total).toBe(1);
    expect(found.items[0].full_name).toBe('А_%\\');
  });
  it('ищет телефон по подстроке', async () => {
    expect((await search('000002')).total).toBe(1);
  });

  it('HTTP: буквенно-цифровое имя и ё/Ё не ломаются нормализацией телефона', async () => {
    try {
      await pool.query('INSERT INTO clients.clients(company_id,phone,full_name) VALUES($1,$2,$3)',
        [companyId, '8 (911) 111-22-33', 'Клиент2 Ёлкина']);
      for (const term of ['кЛиЕнТ2', 'ё', 'Ё', '+7 (911) 111-22-33', '8 911 111 22 33', '1112233']) {
        const found = await httpSearch(term);
        expect(found.total, term).toBe(1);
        expect(found.items[0].full_name).toBe('Клиент2 Ёлкина');
      }
      expect((await httpSearch('е')).total).toBe(0);
      const unauthorized = await fetch(`${base}/api/clients?autocomplete=1&search=а`);
      expect(unauthorized.status).toBe(401);
    } finally { await pool.query("DELETE FROM clients.clients WHERE company_id=$1 AND full_name='Клиент2 Ёлкина'", [companyId]); }
  });

  it('HTTP: удалённые не забирают первые 10 мест автодополнения', async () => {
    try {
      for (let i = 0; i < 12; i++) await pool.query(
        'INSERT INTO clients.clients(company_id,phone,full_name,is_deleted) VALUES($1,$2,$3,true)',
        [companyId, `788800000${String(i).padStart(2, '0')}`, `Тест А${i}`]);
      await pool.query('INSERT INTO clients.clients(company_id,phone,full_name) VALUES($1,$2,$3)',
        [companyId, '78880000099', 'Тест Я']);
      const found = await httpSearch('тест', '&autocomplete=1');
      expect(found.total).toBe(1);
      expect(found.items).toHaveLength(1);
      expect(found.items[0].full_name).toBe('Тест Я');
      expect((await httpSearch('тест')).total).toBe(13);
      expect((await httpSearch(' ', '&autocomplete=1')).items).toEqual([]);
    } finally { await pool.query("DELETE FROM clients.clients WHERE company_id=$1 AND full_name LIKE 'Тест %'", [companyId]); }
  });
});
