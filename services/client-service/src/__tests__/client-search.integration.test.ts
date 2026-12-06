import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';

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
    if (!['127.0.0.1', 'localhost'].includes(target.hostname)
      || target.port !== '55436' || !['/postgres', '/samaya_release_test'].includes(target.pathname)) {
      throw new Error('Нужна отдельная локальная тестовая БД на порту 55436');
    }
    safeDatabase = true;
    for (const [i, name] of names.entries()) {
      await pool.query('INSERT INTO clients.clients(company_id, phone, full_name) VALUES($1,$2,$3)', [companyId, `7999000000${i}`, name]);
    }
    await pool.query('INSERT INTO clients.clients(company_id, phone, full_name) VALUES($1,$2,$3)', [otherCompanyId, '79990000009', 'Амина чужая']);
  });
  afterAll(async () => {
    if (safeDatabase) await pool.query('DELETE FROM clients.clients WHERE company_id=ANY($1::uuid[])', [[companyId, otherCompanyId]]);
    await pool.end();
  });

  const search = (term: string, limit = 50, offset = 0) => listClients({ companyId, segment: 'all', search: term, limit, offset });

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
});
