import { expect, it, vi } from 'vitest';
const query = vi.hoisted(() => vi.fn());
vi.mock('../db', () => ({ pool: { query } }));
import { loadZoneCatalog } from '../ai/price-dialog';
import router from '../routes/ai';
import { renderContourCity } from '../ai/contour-city';
import { parsePriceZones, zonePrice, renderPrices, type ZoneCatalog } from '../ai/price';

it('устаревший каталог не продаёт chin, а входящее намерение сохраняется', () => {
  const stale: ZoneCatalog = new Map([['chin', { key: 'chin', title: 'подбородок', byWeight: false, flat: [150000,200000] }]]);
  expect(zonePrice('chin', 'moscow', null, stale)).toBeNull();
  expect(renderPrices('{цена:chin}', stale)).not.toContain('₽');
  expect(zonePrice('contour_lift', 'moscow', null)).toBeNull();
  expect(parsePriceZones('цена овала лица')).toEqual(['chin']);
});

it('пустой, ошибочный или неполный каталог не возвращает встроенный прайс', async () => {
  query.mockResolvedValueOnce({ rows: [] }).mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ rows: [{ zone_key: 'arms', by_weight: true }] }).mockResolvedValueOnce({ rows: [] });
  for (let n = 0; n < 3; n++) expect((await loadZoneCatalog('company')).size).toBe(0);
});
it('цена по городу заменяет один маркер, но не дублирует сумму', () => {
  expect(renderContourCity('Contour Lift {цена:contour_lift}', 420000)).toBe('Contour Lift 420 000 ₽');
  expect(renderContourCity('Contour Lift {цена:contour_lift} 300.000₽', 420000)).toBeNull();
});
it.each(['{цена:chin}', '{цена:arms:москва}', 'Овал лица — 150 000 ₽'])('ручной код не возвращает %s даже вместе с фото', async body => {
  query.mockImplementation(async (sql: string) => {
    if (sql.includes('ai.reply_templates')) return { rows: [{ topic: 'other', body: `--- фото: legs\n${body}` }] };
    if (sql.includes('ai.reply_is_unsafe')) return { rows: [{ blocked: true }] };
    return { rows: [] };
  });
  const handler = (router as any).stack.find((s: any) => s.route?.path === '/shortcut/:code').route.stack.at(-1).handle;
  const json = vi.fn(), next = vi.fn();
  await handler({ params: { code: '3' }, auth: { company_id: 'company' } }, { json }, next);
  expect(json).not.toHaveBeenCalled();
  expect(next).toHaveBeenCalledWith(expect.objectContaining({ code: 'unsafe_reply' }));
});
