import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../db', () => ({ pool: { query: vi.fn() } }));
import { pool } from '../db';
import { listClients } from '../clients.service';

const query = vi.mocked(pool.query);
beforeEach(() => { query.mockReset(); });

async function search(term: string) {
  query.mockResolvedValueOnce({ rows: [] } as never);
  query.mockResolvedValueOnce({ rows: [{ cnt: 0 }] } as never);
  await listClients({ companyId: '00000000-0000-0000-0000-000000000001', segment: 'all', search: term, limit: 50, offset: 0 });
  return query.mock.calls as unknown as [string, unknown[]][];
}

describe('Поиск клиента с первой буквы', () => {
  it('ищет префикс каждого слова ФИО в базе, а не произвольную подстроку', async () => {
    const calls = await search(' а ');
    for (const [sql, params] of calls) {
      expect(sql).toContain('regexp_split_to_table');
      expect(sql).toContain('ILIKE');
      expect(params).toContain('а%');
    }
  });

  it('сохраняет поиск подстроки телефона отдельным параметром', async () => {
    const calls = await search('928');
    expect(calls[0][1]).toContain('928%');
    expect(calls[0][1]).toContain('%928%');
  });

  it('экранирует обратный слеш, процент и подчёркивание как буквальный ввод', async () => {
    const calls = await search('А_%\\');
    for (const [sql, params] of calls) {
      expect(params).toContain('А\\_\\%\\\\%');
      expect(sql).toContain('ESCAPE chr(92)');
    }
  });

  it('стабильно сортирует одинаковые ФИО для постраничного выбора', async () => {
    const calls = await search('а');
    expect(calls[0][0]).toContain('ORDER BY c.full_name ASC, c.id ASC');
  });

  it('согласует поиск с сегментом и периодом последнего визита', async () => {
    query.mockResolvedValueOnce({ rows: [] } as never);
    query.mockResolvedValueOnce({ rows: [{ cnt: 0 }] } as never);
    await listClients({ companyId: '00000000-0000-0000-0000-000000000001', segment: 'regular', search: 'а', limit: 10, offset: 2,
      lastVisitFrom: '2026-12-01', lastVisitTo: '2026-12-06' });
    const calls = query.mock.calls as unknown as [string, unknown[]][];
    expect(calls[0][1].slice(6)).toEqual(['regular', 'а%', '%а%', '2026-12-01', '2026-12-06', 10, 2]);
    expect(calls[1][1].slice(6)).toEqual(['regular', 'а%', '%а%', '2026-12-01', '2026-12-06']);
    expect(calls[0][0]).toContain('LIMIT $12 OFFSET $13');
    expect(calls[1][0]).toContain('>= $10::date');
    expect(calls[1][0]).toContain('<= $11::date');
  });

  it('не добавляет поиск для пустой строки', async () => {
    const calls = await search('  ');
    expect(calls[0][0]).not.toContain('regexp_split_to_table');
    expect(calls[0][1]).toHaveLength(8);
  });
});
