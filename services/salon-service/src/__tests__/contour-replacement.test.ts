import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  process.env.TYPESAFE_API_KEY = 'fixture-only';
  // Старый env на сервере не должен вернуть заменённую услугу в опросник.
  process.env.AI_LL_PRICE_TOPICS = 'price_chin,price_belly,price_arms,arms_interest,price_all_zones,contour_lift';
  return { query: vi.fn(), notify: vi.fn(async () => ({ ok: true })) };
});
vi.mock('../ai/dialog-scenario', async () => (await import('./fixtures/dialog-scenario')).legacyScenarioFixture);
vi.mock('../db', () => ({ pool: { query: mocks.query } }));
vi.mock('../ai/telegram', () => ({ notifyNeedsReply: mocks.notify, sendTelegram: vi.fn(), telegramTarget: vi.fn(), tgDispatcher: vi.fn() }));
vi.mock('../ai/telegram-replies', () => ({ rememberNotification: vi.fn() }));
import router from '../routes/ai';
import type { Template } from '../ai/classifier';
import { parseAskTemplate } from '../ai/price';
// Исправление бизнес-требования: canonical замена сохранена, но до города цена запрещена.
const ASK = parseAskTemplate('').city;

// Только тестовая сумма-маркер, не новый прайс и не утверждение о процедуре.
const BODY = 'DB fixture Contour Lift: 432 109 ₽\nДословная вторая строка 🌷';
const template = (topic: string, extra: Partial<Template> = {}): Template => ({
  id: topic, topic, title: topic, matcher: `Тема ${topic}`, body: `DB ${topic}`,
  enabled: true, autosend: true, ...extra,
});
let templates: Template[];
let state: Record<string, unknown> | null;
let jev: ReturnType<typeof vi.fn>;
const handler = (route: string) => (router as any).stack.find((s: any) => s.route?.path === route).route.stack.at(-1).handle;
async function request(route: string, text: string) {
  const json = vi.fn(); const next = vi.fn();
  await handler(route)({ body: { text, thread_id: 'fixture', channel: 'instagram' }, auth: { company_id: 'fixture' } }, { json }, next);
  expect(next).not.toHaveBeenCalled();
  expect(json).toHaveBeenCalledTimes(1);
  return json.mock.calls[0][0];
}
function criteria() {
  return JSON.parse(jev.mock.calls.at(-1)![1].body).questions.theme.criteria;
}
beforeEach(() => {
  vi.clearAllMocks();
  templates = [
    template('price_chin', { enabled: false, body: 'СТАРОЕ: 150 000 / 200 000 ₽', matcher: 'Цена липосакции подбородка и овала лица' }),
    template('contour_lift', { body: BODY, matcher: 'Интерес к Contour Lift' }),
    template('liposakciya_ruk', { body: 'Здравствуйте!\nКакой город и услуга?' }),
    template('thanks', { enabled: false }),
  ];
  state = null;
  mocks.query.mockImplementation(async (sql: string, params: any[] = []) => {
    if (sql.includes('FROM ai.reply_templates')) {
      if (sql.includes('topic <> ALL')) return { rows: templates.filter(t => !params[1].includes(t.topic)) };
      return { rows: templates.filter(t => t.topic === params[1]) };
    }
    if (sql.includes('FROM ai.price_zones')) return { rows: [
      { zone_key: 'contour_lift', title: 'Contour Lift', by_weight: false, price_kaspiysk: 300000, price_moscow: 400000 },
      { zone_key: 'belly', title: 'живот', by_weight: true },
    ] };
    if (sql.includes('FROM ai.price_steps')) return { rows: [{ zone_key: 'belly', max_weight: null, price_kaspiysk: 250000, price_moscow: 350000 }] };
    if (sql.includes('FROM ai.price_dialog')) return { rows: state ? [state] : [] };
    return { rows: [] };
  });
  jev = vi.fn(async () => ({ ok: true, json: async () => ({ answers: { theme: { choice: 'contour_lift', confidence: 0.99 } } }) }));
  vi.stubGlobal('fetch', jev);
});
afterEach(() => { vi.unstubAllGlobals(); });

const PHRASES = [
  'Лазерная липосакция подбородка',
  'Лазерная липосакция подбородка(овала лица) сколько стоит ? 🌷',
  'второй подбородок', 'овал лица', 'Contour Lift',
];
const STATES: [string, () => Record<string, unknown> | null][] = [
  ['без состояния', () => null],
  ['collecting', () => ({ fresh: true, zones: ['chin'], asked_at: new Date() })],
  ['confirmed', () => ({ fresh: true, city: 'moscow', weight: 65, zones: ['chin'], confirm_asked_at: new Date() })],
  ['quoted', () => ({ fresh: true, city: 'moscow', weight: 65, zones: ['chin'], quoted_at: new Date() })],
  ['quoted + другой город', () => ({ fresh: true, city: 'kaspiysk', zones: ['chin'], quoted_at: new Date() })],
];
describe.each(['/reply', '/try'])('%s: canonical Contour с обязательным городом', route => {
  describe.each(STATES)('%s', (_name, makeState) => {
    it.each(PHRASES)('%s', async text => {
      state = makeState();
      const input = _name === 'quoted + другой город' ? `${text}\nМосква` : text;
      const result = await request(route, input);
      expect(jev).toHaveBeenCalledTimes(1);
      expect(criteria()).not.toHaveProperty('price_chin');
      expect(criteria().contour_lift).toContain('подбородок');
      expect(result).toMatchObject({ topic: 'contour_lift', action: 'sent',
        reply: _name === 'quoted + другой город' ? BODY.replace('432 109 ₽', '400 000 ₽') : ASK });
      expect(result.reply).not.toMatch(/150\s?000|200\s?000|вес/);
      expect(mocks.query.mock.calls.some(([sql]) => /INSERT INTO ai.price_dialog/.test(sql))).toBe(false);
    });
  });
  it.each([
    [true, true, 'sent'], [true, false, 'draft'], [false, true, 'skipped'], [false, false, 'skipped'],
  ])('enabled=%s autosend=%s → %s', async (enabled, autosend, action) => {
    Object.assign(templates.find(t => t.topic === 'contour_lift')!, { enabled, autosend });
    const result = await request(route, PHRASES[0]);
    expect(result).toMatchObject({ topic: 'contour_lift', action, reply: enabled ? ASK : null });
    expect(mocks.query.mock.calls.some(([sql]) => /INSERT INTO ai.price_dialog/.test(sql))).toBe(false);
    if (route === '/reply') expect(mocks.notify).toHaveBeenCalledTimes(action === 'draft' ? 1 : 0);
  });
  it('низкая уверенность Jev не становится автоответом', async () => {
    jev.mockResolvedValue({ ok: true, json: async () => ({ answers: { theme: { choice: 'contour_lift', confidence: 0.84 } } }) });
    expect(await request(route, PHRASES[0])).toMatchObject({ topic: 'contour_lift', action: 'draft', reply: ASK });
    expect(mocks.query.mock.calls.some(([sql]) => /INSERT INTO ai.price_dialog/.test(sql))).toBe(false);
  });
  it('ошибка чтения каталога не отправляет ни шаблон, ни старую цену', async () => {
    const query = mocks.query.getMockImplementation()!;
    mocks.query.mockImplementation(async (sql: string, params: any[]) => {
      if (sql.includes('topic <> ALL')) throw new Error('fixture DB error');
      return query(sql, params);
    });
    const json = vi.fn(); const next = vi.fn();
    await handler(route)({ body: { text: PHRASES[0], thread_id: 'fixture' }, auth: { company_id: 'fixture' } }, { json }, next);
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ message: 'fixture DB error' }));
    expect(json).not.toHaveBeenCalled();
    expect(jev).not.toHaveBeenCalled();
    expect(mocks.query.mock.calls.some(([sql]) => /INSERT INTO ai.price_dialog/.test(sql))).toBe(false);
  });
});

describe('guard и независимые решения Jev', () => {
  it('Contour autosend=true не обходит действующую паузу человека 12ч', async () => {
    const query = mocks.query.getMockImplementation()!;
    mocks.query.mockImplementation(async (sql: string, params: any[]) => {
      if (sql.includes('WITH msgs AS')) return { rows: [{ human: true, answered: false }] };
      return query(sql, params);
    });
    const result = await request('/reply', PHRASES[0]);
    expect(result).toMatchObject({ topic: 'contour_lift', action: 'draft', reply: ASK });
    expect(result.reason).toContain('12 ч');
    expect(mocks.notify).toHaveBeenCalledTimes(1);
    expect(mocks.query.mock.calls.find(([sql]) => sql.includes('WITH msgs AS'))![1][2]).toBe(12);
  });
  it('ошибка проверки участия человека оставляет Contour черновиком', async () => {
    const query = mocks.query.getMockImplementation()!;
    mocks.query.mockImplementation(async (sql: string, params: any[]) => {
      if (sql.includes('WITH msgs AS')) throw new Error('fixture guard unavailable');
      return query(sql, params);
    });
    expect(await request('/reply', PHRASES[0])).toMatchObject({ topic: 'contour_lift', action: 'draft', reply: ASK });
  });
  it.each(['/reply', '/try'])('%s: старый ключ не может вернуть старый текст даже при autosend=true', async route => {
    Object.assign(templates.find(t => t.topic === 'price_chin')!, { enabled: true, autosend: true });
    jev.mockResolvedValue({ ok: true, json: async () => ({ answers: { theme: { choice: 'price_chin', confidence: 0.99 } } }) });
    expect(await request(route, PHRASES[0])).toMatchObject({ topic: 'price_chin', action: 'draft', reply: null });
    expect(criteria()).not.toHaveProperty('price_chin');
  });
  it.each(['/reply', '/try'])('%s: ошибка Jev не возвращает подбородок в прайс', async route => {
    jev.mockResolvedValue({ ok: false, status: 503, text: async () => 'fixture unavailable' });
    const result = await request(route, PHRASES[0]);
    expect(result).toMatchObject({ ok: false, action: 'failed', reply: null });
    expect(mocks.query.mock.calls.some(([sql]) => /INSERT INTO ai.price_dialog/.test(sql))).toBe(false);
  });
  describe.each(['/reply', '/try'])('%s: сомнение Jev не возвращает заменённую услугу в старый прайс', route => {
    it.each([...PHRASES, 'второй подбородок\nживот'])('%s → manual_review без опроса', async text => {
      jev.mockResolvedValue({ ok: true, json: async () => ({ answers: { theme: { choice: 'manual_review', confidence: 0.6 } } }) });
      const result = await request(route, text);
      expect(result).toMatchObject({ topic: 'manual_review', action: 'draft', reply: null });
      expect(mocks.query.mock.calls.some(([sql]) => /INSERT INTO ai.price_dialog/.test(sql))).toBe(false);
    });
  });
  describe.each(['/reply', '/try'])('%s не подменяет Jev', route => {
    it.each([
      ['booking', 'Хочу записаться на Contour Lift'],
      ['medical', 'Можно ли липосакцию подбородка при заболевании?'],
      ['thanks', 'Спасибо'],
    ])('%s не становится Contour', async (topic, text) => {
      if (topic !== 'thanks') templates.push(template(topic, { autosend: false }));
      state = { fresh: true, zones: ['chin'], asked_at: new Date() };
      jev.mockResolvedValue({ ok: true, json: async () => ({ answers: { theme: { choice: topic, confidence: 0.99 } } }) });
      const result = await request(route, text);
      expect(result).toMatchObject({ topic, action: topic === 'thanks' ? 'skipped' : 'draft', reply: topic === 'thanks' ? null : `DB ${topic}` });
      expect(mocks.query.mock.calls.some(([sql]) => /INSERT INTO ai.price_dialog/.test(sql))).toBe(false);
      expect(criteria()).toHaveProperty(topic);
    });
  });
});

describe('/try: полный маршрут других LL-тем сохранён', () => {
  it('выбранная Jev цена живота запускает тот же опрос, что /reply', async () => {
    templates.push(template('price_belly', { autosend: false }));
    jev.mockResolvedValue({ ok: true, json: async () => ({ answers: { theme: { choice: 'price_belly', confidence: 0.99 } } }) });
    const result = await request('/try', 'Лазерная липосакция живота');
    expect(result.topic).toBe('liposakciya_ruk');
    expect(result.action).toBe('sent');
    expect(result.reply).not.toBe('DB price_belly');
    expect(mocks.query.mock.calls.some(([sql]) => /INSERT INTO ai.price_dialog/.test(sql))).toBe(true);
    expect(mocks.query.mock.calls.some(([sql]) => /DELETE FROM ai.price_dialog/.test(sql))).toBe(true);
  });
});

describe('каталог замены закрывается безопасно', () => {
  it('устаревший matcher ручной служебной темы не попадает в canonical criteria', async () => {
    templates.find(t => t.topic === 'contour_lift')!.matcher = 'Клиент спрашивает про Contour Lift, Morpheus 8, FaceTite, комплексную работу с овалом лица и шеей. Служебная тема для ручной отправки менеджером.';
    await request('/reply', 'второй подбородок');
    expect(criteria().contour_lift).not.toContain('Служебная тема');
    expect(criteria().contour_lift).not.toContain('ручной отправки');
  });
  it.each(['/reply', '/try'])('%s: отсутствующий replacement остаётся canonical намерением без старого ответа', async route => {
    templates = templates.filter(t => t.topic !== 'contour_lift');
    const result = await request(route, 'Лазерная липосакция подбородка');
    expect(criteria()).not.toHaveProperty('price_chin');
    expect(criteria().contour_lift).toContain('подбородок');
    expect(result).toMatchObject({ topic: 'contour_lift', action: 'draft', reply: null });
    expect(mocks.query.mock.calls.some(([sql]) => /INSERT INTO ai.price_dialog/.test(sql))).toBe(false);
  });
});

describe('замена подбородка на единственную canonical-тему Contour Lift', () => {
  it('полный /reply спрашивает город, а Jev получает aliases без старой конкурирующей темы', async () => {
    const result = await request('/reply', 'Лазерная липосакция подбородка');
    expect(criteria()).not.toHaveProperty('price_chin');
    expect(criteria().contour_lift).toContain('подбородок');
    expect(criteria().contour_lift).toContain('овал лица');
    expect(criteria()).toHaveProperty('thanks');
    expect(result).toMatchObject({ topic: 'contour_lift', action: 'sent', reply: ASK });
    expect(mocks.query.mock.calls.some(([sql]) => /INSERT INTO ai.price_dialog/.test(sql))).toBe(false);
  });
});
