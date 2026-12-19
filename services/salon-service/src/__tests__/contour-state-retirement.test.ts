import { activePrices } from './fixtures/active-prices';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  process.env.TYPESAFE_API_KEY = 'fixture-only';
  return { query: vi.fn(), notify: vi.fn(async () => ({ ok: true })) };
});
vi.mock('../ai/dialog-scenario', async () => (await import('./fixtures/dialog-scenario')).legacyScenarioFixture);
vi.mock('../db', () => ({ pool: { query: mocks.query } }));
vi.mock('../ai/telegram', () => ({ notifyNeedsReply: mocks.notify, sendTelegram: vi.fn(), telegramTarget: vi.fn(), tgDispatcher: vi.fn() }));
vi.mock('../ai/telegram-replies', () => ({ rememberNotification: vi.fn() }));
import router from '../routes/ai';
import { handleMessage } from '../ai/price-dialog';
import { parseAskTemplate } from '../ai/price';
import type { Template } from '../ai/classifier';

const template = (topic: string, extra: Partial<Template> = {}): Template => ({
  id: topic, topic, title: topic, matcher: `Тема ${topic}`, body: `DB ${topic}`,
  enabled: true, autosend: true, ...extra,
});
let priced: boolean;
let templates: Template[];
let state: Record<string, any>;
let jev: ReturnType<typeof vi.fn>;
const choose = (topic: string) => jev.mockResolvedValue({ ok: true, json: async () => ({ answers: { theme: { choice: topic, confidence: 0.99 } } }) });
async function request(text: string) {
  const handler = (router as any).stack.find((s: any) => s.route?.path === '/reply').route.stack.at(-1).handle;
  const json = vi.fn(); const next = vi.fn();
  await handler({ body: { text, thread_id: 'fixture', channel: 'instagram' }, auth: { company_id: 'fixture' } }, { json }, next);
  expect(next).not.toHaveBeenCalled();
  expect(json).toHaveBeenCalledTimes(1);
  return json.mock.calls[0][0];
}
const writes = () => mocks.query.mock.calls.filter(([sql]) => /INSERT INTO ai.price_dialog/.test(sql));
beforeEach(() => {
  priced = false;
  vi.clearAllMocks();
  templates = ['liposakciya_ruk', 'contour_lift', 'price_belly', 'price_arms', 'booking', 'medical'].map(t => template(t));
  state = { fresh: true, zones: ['chin'], asked_at: new Date(), updated_at: new Date() };
  mocks.query.mockImplementation(async (sql: string, p: any[] = []) => {
    const price = priced && activePrices(sql);
    if (price) return price;
    if (sql.includes('FROM ai.reply_templates')) return { rows: templates.filter(t => sql.includes('topic <> ALL') ? !p[1].includes(t.topic) : t.topic === p[1]) };
    if (sql.includes('FROM ai.price_dialog')) return { rows: [state] };
    if (sql.includes('INSERT INTO ai.price_dialog')) state = {
      fresh: true, city: p[3], weight: p[4], zones: p[5], armpits: p[6], pubis_belly: p[7],
      quoted_at: p[8], asked_at: p[9], confirm_asked_at: p[10], prior_city: p[3], prior_weight: p[4], updated_at: new Date(),
    };
    return { rows: [] };
  });
  jev = vi.fn(); choose('manual_review'); vi.stubGlobal('fetch', jev);
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('подтверждение с активной зоной проходит Jev до безопасного fallback', () => {
  const pending = () => {
    priced = true;
    state = { fresh: true, zones: ['belly'], confirm_asked_at: new Date(),
      prior_city: 'moscow', prior_weight: 70, updated_at: new Date() };
  };
  it('«да, живот» считает подтверждённые 350 000 без второго опроса', async () => {
    pending();
    const result = await request('да, живот');
    expect(jev).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ action: 'sent', topic: 'liposakciya_ruk' });
    expect(result.reply).toContain('350 000');
    expect(state.confirm_asked_at).toBeNull();
    expect(state.quoted_at).toBeInstanceOf(Date);
  });
  it('«Нет, теперь ноги» продолжает существующий отказ и спрашивает новый город', async () => {
    pending();
    const result = await request('Нет, теперь ноги');
    expect(jev).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ action: 'sent', topic: 'liposakciya_ruk' });
    expect(result.reply).toMatch(/город/i);
    expect(state.confirm_asked_at).toBeNull();
    expect(state.city).toBeNull();
  });
  it.each(['booking', 'medical', 'contour_lift'])('выбор Jev %s не заменяется подтверждением цены', async topic => {
    pending(); choose(topic);
    expect(await request('да, живот')).toMatchObject({ topic, reply: topic === 'contour_lift' ? parseAskTemplate('').city : `DB ${topic}` });
    expect(jev).toHaveBeenCalledTimes(1);
    expect(writes()).toHaveLength(0);
  });
  it.each(['да, подбородок', 'да, Contour Lift', 'да, живот, можно при диабете', 'нет, теперь ноги, запишите'])('%s не даёт fallback', async text => {
    pending();
    expect(await request(text)).toMatchObject({ action: 'draft', reply: null });
    expect(jev).toHaveBeenCalledTimes(1);
    expect(writes()).toHaveLength(0);
  });
  it('без pending подтверждения фраза не становится новым опросом', async () => {
    state = { fresh: true, zones: ['belly'], asked_at: new Date(), updated_at: new Date() };
    expect(await request('да, живот')).toMatchObject({ action: 'draft', reply: null });
    expect(jev).toHaveBeenCalledTimes(1);
    expect(writes()).toHaveLength(0);
  });
});

describe('замещённая услуга не оживает из состояния при пустом DB-прайсе', () => {
  it.each(['collecting', 'quoted', 'confirmed', 'mixed'])('%s + короткий город не считает старую или частичную цену', async mode => {
    if (mode === 'quoted') Object.assign(state, { city: 'moscow', quoted_at: new Date() });
    if (mode === 'confirmed') Object.assign(state, { confirm_asked_at: new Date(), prior_city: 'moscow', prior_weight: 70 });
    if (mode === 'mixed') Object.assign(state, { zones: ['chin', 'belly'], weight: 70 });
    const result = await request(mode === 'quoted' ? 'Каспийск' : 'Москва');
    expect(result).toMatchObject({ action: 'draft', reply: null });
    expect(writes()).toHaveLength(0);
  });
  it.each(['chin', 'contour_lift'])('подтверждение и вес не оживляют сохранённую %s', async zone => {
    state.zones = [zone]; state.confirm_asked_at = new Date();
    state.prior_city = 'moscow'; state.prior_weight = 70;
    for (const text of ['да', '70']) {
      expect(await request(text)).toMatchObject({ action: 'draft', reply: null });
    }
    expect(writes()).toHaveLength(0);
  });
  it('DB-прайс без chin не превращает mixed state в частичную цену живота', async () => {
    Object.assign(state, { zones: ['chin', 'belly'], weight: 70 });
    const query = mocks.query.getMockImplementation()!;
    mocks.query.mockImplementation(async (sql: string, p: any[]) => {
      if (sql.includes('FROM ai.price_zones')) return { rows: [{ zone_key: 'belly', title: 'живот', by_weight: true }] };
      if (sql.includes('FROM ai.price_steps')) return { rows: [{ zone_key: 'belly', max_weight: null, price_kaspiysk: 250000, price_moscow: 350000 }] };
      return query(sql, p);
    });
    expect(await request('Москва')).toMatchObject({ action: 'draft', reply: null });
    expect(writes()).toHaveLength(0);
  });
  it.each(['enabled', 'disabled', 'missing'])('Contour %s → город не возрождает chin', async mode => {
    if (mode === 'disabled') templates.find(t => t.topic === 'contour_lift')!.enabled = false;
    if (mode === 'missing') templates = templates.filter(t => t.topic !== 'contour_lift');
    choose('contour_lift'); await request('второй подбородок');
    choose('manual_review');
    expect(await request('Москва')).toMatchObject({ action: 'draft', reply: null });
    expect(writes()).toHaveLength(0);
  });
  it.each(['подбородок Москва', 'Contour Lift Москва', 'живот и подбородок Москва 70'])('прямой price-dialog не считает %s', async text => {
    const result = await handleMessage({ companyId: 'fixture', channel: 'instagram', threadId: 'fixture', text, fresh: true });
    expect(result).toMatchObject({ kind: 'handover', reply: null });
    expect(writes()).toHaveLength(0);
  });
  it.each([
    ['живот', 'price_belly', 'belly'], ['ноги', 'liposakciya_ruk', 'legs_circular'], ['руки', 'price_arms', 'arms'],
  ])('явное новое намерение %s после chin остаётся рабочим', async (text, topic, zone) => {
    priced = true;
    choose(topic);
    const result = await request(`${text} Москва 70`);
    expect(jev).toHaveBeenCalledTimes(1);
    expect(result.action).toBe('sent');
    expect(state.zones).toEqual([zone]);
    expect(state.quoted_at).toBeInstanceOf(Date);
    expect(result.reply).not.toMatch(/подбород|Contour/);
  });
});