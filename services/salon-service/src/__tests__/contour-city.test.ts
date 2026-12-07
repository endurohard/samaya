import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => {
  process.env.TYPESAFE_API_KEY = 'fixture';
  return { query: vi.fn(), notify: vi.fn(async () => ({ ok: true })) };
});
vi.mock('../ai/dialog-scenario', async () => (await import('./fixtures/dialog-scenario')).legacyScenarioFixture);
vi.mock('../db', () => ({ pool: { query: mocks.query } }));
vi.mock('../ai/telegram', () => ({ notifyNeedsReply: mocks.notify, sendTelegram: vi.fn(), telegramTarget: vi.fn(), tgDispatcher: vi.fn() }));
vi.mock('../ai/telegram-replies', () => ({ rememberNotification: vi.fn() }));
import router from '../routes/ai';
import { parseAskTemplate } from '../ai/price';
import { classify, type Template, type DeliveredQuestionContext } from '../ai/classifier';
const WHICH_CITY_MATCHER = 'Уточнение города приёма перед расчётом стоимости. Служебная тема для ручной отправки менеджером.';
function expectContextualCriteria(body: any) {
  const criteria = body.questions.theme.criteria;
  expect(criteria.contour_lift).toContain('ответ на ожидаемое поле города после доставленного вопроса Contour Lift');
  expect(criteria.contour_lift).toContain('Москва');
  expect(criteria.contour_lift).toContain('Каспийск');
  expect(criteria.which_city).toContain('новый самостоятельный вопрос о географии приёма');
  expect(criteria.which_city).toContain('не ответ на ожидаемое поле города');
  expect(criteria.which_city).not.toContain('Служебная тема');
}
const BODY = 'CONTOUR LIFT (лазерная липосакция средней, нижней трети и шеи, а также Morpheus 8 и FaceTite) 300.000₽\n\n🔴 ЛЛ овал лица, средней, нижней трети и шеи (устраняет жировые ловушки)\n🔴 FaceTite (подтягивает кожу и мышцы платизмы)\n🔴 Микроигольчатый RF-лифтинг Morpheus 8 (уплотняет и сокращает кожный лоскут)';
const ASK = parseAskTemplate('').city;
const tpl = (topic: string, body = topic): Template => ({ id: topic, topic, title: topic, body, enabled: true, autosend: true, matcher: topic });
let templates: Template[], zones: any[], previous: any, state: any, jev: any;
const choose = (topic: string, confidence = 0.99) => jev.mockResolvedValue({ ok: true, json: async () => ({ answers: { theme: { choice: topic, confidence } } }) });
// Уверенный ответ fixture допустим лишь при фактической передаче доказанного контекста.
function chooseContextualContour() {
  jev.mockImplementation(async (_url: string, init: any) => {
    const state = JSON.parse(init.body).state;
    expect(state).toContain(ASK);
    expect(state).toContain('"expectedField":"city"');
    expect(state).toContain('"topic":"contour_lift"');
    return { ok:true, json:async () => ({ answers:{ theme:{ choice:'contour_lift',confidence:0.99 } } }) };
  });
}
async function request(text: string, route = '/reply') {
  const h = (router as any).stack.find((s: any) => s.route?.path === route).route.stack.at(-1).handle;
  const json = vi.fn(), next = vi.fn();
  await h({ body: { text, thread_id: 'fixture', channel: 'instagram' }, auth: { company_id: 'fixture' } }, { json }, next);
  expect(next).not.toHaveBeenCalled();
  return json.mock.calls[0][0];
}
beforeEach(() => {
  vi.clearAllMocks(); previous = null; state = null;
  templates = [tpl('contour_lift', BODY), tpl('liposakciya_ruk'), tpl('booking'), tpl('medical'), tpl('price_belly'), tpl('price_arms')];
  zones = [{ zone_key: 'contour_lift', title: 'Contour Lift', by_weight: false, price_kaspiysk: 300000, price_moscow: 400000 }];
  mocks.query.mockImplementation(async (sql: string, p: any[] = []) => {
    if (sql.includes('FROM ai.reply_templates')) return { rows: templates.filter(t => sql.includes('topic <> ALL') ? !p[1].includes(t.topic) : t.topic === p[1]) };
    if (sql.includes('FROM ai.price_zones')) return { rows: zones };
    if (sql.includes('FROM ai.reply_log')) return { rows: previous ? [previous] : [] };
    if (sql.includes('FROM ai.price_dialog')) return { rows: state ? [state] : [] };
    return { rows: [] };
  });
  jev = vi.fn(); choose('contour_lift'); vi.stubGlobal('fetch', jev);
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('контекстный каталог до выбора Jev', () => {
  const context: DeliveredQuestionContext = { topic:'contour_lift', previousQuestion:ASK, expectedField:'city' };
  it.each(['Москва', 'Каспийск'])('%s: outgoing criteria разделяют ответ поля и вопрос географии', async city => {
    templates.push({ ...tpl('which_city'), matcher:WHICH_CITY_MATCHER, autosend:false });
    const snapshot = structuredClone(templates);
    await classify('fixture', city, null);
    const baseline = JSON.parse(jev.mock.calls.at(-1)![1].body).questions.theme.criteria;
    await classify('fixture', city, null, context);
    const body = JSON.parse(jev.mock.calls.at(-1)![1].body);
    expectContextualCriteria(body);
    const { contour_lift, which_city, ...others } = body.questions.theme.criteria;
    const { contour_lift: oldContour, which_city: oldCity, ...oldOthers } = baseline;
    expect(others).toEqual(oldOthers);
    expect(baseline.which_city).toBe(WHICH_CITY_MATCHER);
    expect(oldContour).not.toContain('ответ на ожидаемое поле города');
    expect(templates).toEqual(snapshot);
  });
  it.each([
    undefined, null, { ...context, topic:'booking' }, { ...context, expectedField:'weight' },
    { ...context, previousQuestion:'' }, { ...context, previousQuestion:'   ' },
    { ...context, previousQuestion:42 },
  ])('без/с невалидным context=%s каталог и state не меняются', async invalid => {
    templates.push({ ...tpl('which_city'), matcher:WHICH_CITY_MATCHER });
    await classify('fixture', 'Москва', null);
    const baseline = JSON.parse(jev.mock.calls.at(-1)![1].body);
    await classify('fixture', 'Москва', null, invalid as DeliveredQuestionContext);
    expect(JSON.parse(jev.mock.calls.at(-1)![1].body)).toEqual(baseline);
    expect(baseline.questions.theme.criteria.which_city).toBe(WHICH_CITY_MATCHER);
  });
  it('контекст не добавляет отсутствующую which_city тему в каталог', async () => {
    await classify('fixture', 'Москва', null, context);
    expect(JSON.parse(jev.mock.calls.at(-1)![1].body).questions.theme.criteria).not.toHaveProperty('which_city');
  });
});

describe('P1b: доставленный контекст передаётся Jev, а не заменяет его решение', () => {
  it.each([['Москва',0.70,'400 000'],['Каспийск',0.83,'300 000']])('%s: контекстный уверенный Contour продолжает цепочку', async (city, probability, amount) => {
    templates.push({ ...tpl('which_city'), matcher:WHICH_CITY_MATCHER, autosend: false });
    previous = { topic:'contour_lift', action:'sent', reply:ASK, delivered:true };
    state = { fresh:true, zones:['legs_circular'], asked_at:new Date() };
    jev.mockImplementation(async (_url: string, init: any) => {
      const body = JSON.parse(init.body);
      expectContextualCriteria(body);
      // Без доставленного вопроса реальный reviewer Jev выбрал which_city .70/.83.
      const contextual = body.state.includes(ASK) && body.state.includes('contour_lift') && body.state.includes('city');
      return { ok:true, json:async () => ({ answers:{ theme:{ choice:contextual ? 'contour_lift' : 'which_city', confidence:contextual ? 0.96 : probability } } }) };
    });
    expect(await request(city)).toMatchObject({ topic:'contour_lift', action:'sent', confidence:0.96, reply:BODY.replace('300.000₽',`${amount} ₽`) });
    expect(jev).toHaveBeenCalledTimes(1);
    const sent = JSON.parse(jev.mock.calls[0][1].body);
    expect(sent.state).toContain(ASK);
    expect(sent.state).toContain(city);
    expect(sent.state).toContain('city');
  });
  it.each([['Москва',0.70],['Каспийск',0.83]])('%s: which_city %s остаётся низкоуверенным draft даже с контекстом', async (city, confidence) => {
    templates.push(tpl('which_city'));
    previous = { topic:'contour_lift', action:'sent', reply:ASK, delivered:true };
    choose('which_city', confidence);
    expect(await request(city)).toMatchObject({ topic:'which_city', action:'draft', confidence, reply:'which_city' });
  });
  it.each(['manual_review','contour_lift'])('Jev %s с низкой уверенностью не получает confidence=1', async topic => {
    previous = { topic:'contour_lift', action:'sent', reply:ASK, delivered:true };
    choose(topic, 0.6);
    expect(await request('Москва')).toMatchObject({ topic, action:'draft', confidence:0.6 });
  });
  it.each(['manual_review','contour_lift','liposakciya_ruk'])('ошибка доставки не разрешает stale-опрос после Jev %s', async topic => {
    state = { fresh:true, zones:['legs_circular'], asked_at:new Date(), weight:70 };
    choose(topic);
    const query = mocks.query.getMockImplementation()!;
    mocks.query.mockImplementation((sql: string, p: any[]) => {
      if (sql.includes('FROM ai.reply_log')) throw new Error('fixture context unavailable');
      return query(sql,p);
    });
    const result = await request('Москва');
    expect(result).toMatchObject({ action:'draft', reply:null });
    expect(mocks.query.mock.calls.some(([sql]) => sql.includes('INSERT INTO ai.price_dialog'))).toBe(false);
  });
  it.each([null, { topic:'contour_lift',action:'sent',reply:ASK,delivered:false }, { topic:'liposakciya_ruk',action:'sent',reply:ASK,delivered:true }])('недостоверный контекст не попадает в Jev: %s', async evidence => {
    previous = evidence;
    choose('manual_review',0.6);
    expect(await request('Москва')).toMatchObject({ topic:'manual_review',action:'draft',confidence:0.6,reply:null });
    expect(JSON.parse(jev.mock.calls[0][1].body).state).not.toContain(ASK);
  });
  it.each(['В каком городе приём?', 'Можно при диабете?', 'Запишите меня', 'Сколько стоят ноги?'])('новый вопрос %s не получает city-slot контекст', async text => {
    previous = { topic:'contour_lift', action:'sent', reply:ASK, delivered:true };
    templates.push(tpl('which_city'));
    const topic = text.startsWith('В каком') ? 'which_city' : text.startsWith('Можно') ? 'medical' : text.startsWith('Запишите') ? 'booking' : 'liposakciya_ruk';
    choose(topic);
    expect((await request(text)).topic).toBe(topic);
    expect(JSON.parse(jev.mock.calls[0][1].body).state).not.toContain(ASK);
  });
});
describe('надёжность продолжения и fail-closed прайс', () => {
  it.each([null, { fresh: true, zones: ['contour_lift'], asked_at: new Date() }])('голый город без доказанной доставки не даёт цену (state=%s)', async stale => {
    state = stale;
    expect(await request('Москва')).toMatchObject({ action: 'draft', reply: null });
  });
  it('низкая confidence нового выбора Contour не повышается контекстом до auto', async () => {
    previous = { topic: 'contour_lift', action: 'sent', reply: ASK, delivered: true };
    choose('contour_lift', 0.6);
    expect(await request('Москва')).toMatchObject({ action: 'draft' });
  });
  it.each(['/reply', '/try'])('%s: новая DB-цена используется вместо 300/400', async route => {
    zones[0].price_moscow = '456789';
    const r = await request('Contour Lift Москва', route);
    expect(r.reply).toBe(BODY.replace('300.000₽', '456 789 ₽'));
  });
  it.each(['empty', 'missing', 'null', 'zero', 'nan', 'weighted', 'error'])('прайс %s не возвращает встроенную цену', async mode => {
    if (mode === 'empty') zones = [];
    if (mode === 'missing') zones[0].zone_key = 'chin';
    if (mode === 'null') zones[0].price_moscow = null;
    if (mode === 'zero') zones[0].price_moscow = 0;
    if (mode === 'nan') zones[0].price_moscow = 'bad';
    if (mode === 'weighted') zones[0].by_weight = true;
    if (mode === 'error') {
      const query = mocks.query.getMockImplementation()!;
      mocks.query.mockImplementation((sql: string, p: any[]) => {
        if (sql.includes('FROM ai.price_zones')) throw new Error('fixture price unavailable');
        return query(sql, p);
      });
    }
    expect(await request('Contour Lift Москва')).toMatchObject({ action: 'draft', reply: null });
  });
  it.each(['draft', 'undelivered', 'wrong-topic', 'wrong-body', 'absent'])('%s не доказательство продолжения stale/mixed Contour', async mode => {
    state = { fresh: true, zones: ['contour_lift', 'belly'], weight: 70, asked_at: new Date() };
    previous = { topic: 'contour_lift', action: 'sent', reply: ASK, delivered: true };
    if (mode === 'draft') previous.action = 'draft';
    if (mode === 'undelivered') previous.delivered = false;
    if (mode === 'wrong-topic') previous.topic = 'liposakciya_ruk';
    if (mode === 'wrong-body') previous.reply = BODY;
    if (mode === 'absent') previous = null;
    choose('manual_review', 0.6);
    expect(await request('Москва')).toMatchObject({ action: 'draft', reply: null });
    expect(mocks.query.mock.calls.some(([sql]) => sql.includes('INSERT INTO ai.price_dialog'))).toBe(false);
  });
  it.each(['booking', 'medical', 'price_belly', 'price_arms', 'liposakciya_ruk'])('новый выбор Jev %s не перехватывается Contour-контекстом', async topic => {
    previous = { topic: 'contour_lift', action: 'sent', reply: ASK, delivered: true };
    choose(topic);
    const r = await request(topic === 'booking' ? 'Москва запишите' : topic === 'medical' ? 'Москва можно при диабете?' : 'живот Москва 70');
    expect(r.topic).not.toBe('contour_lift');
  });
  it.each(['booking', 'medical', 'price_belly', 'price_arms', 'which_city'])('даже короткий город с явным выбором Jev %s не подменяется Contour', async topic => {
    previous = { topic: 'contour_lift', action: 'sent', reply: ASK, delivered: true };
    if (topic === 'which_city') templates.push({ ...tpl(topic), autosend: false });
    choose(topic);
    expect((await request('Москва')).topic).not.toBe('contour_lift');
  });
  it.each(['подбородок и живот Москва 70', 'Contour Lift и руки'])('mixed %s не даёт частичный Contour', async text => {
    expect(await request(text)).toMatchObject({ topic: 'contour_lift', action: 'draft', reply: null });
  });
  it.each(['context-error', 'undelivered', 'no-contour'])('активный прайс ног 700000 и stale state: %s', async mode => {
    zones.push({ zone_key:'legs_circular', title:'Ноги полностью', by_weight:false, price_kaspiysk:600000, price_moscow:700000 });
    state = { fresh:true, zones:['legs_circular'], asked_at:new Date(), weight:70 };
    previous = mode === 'no-contour' ? null : { topic:'contour_lift', action:'sent', reply:ASK, delivered:false };
    if (mode === 'context-error') {
      const query = mocks.query.getMockImplementation()!;
      mocks.query.mockImplementation((sql: string, p: any[]) => {
        if (sql.includes('FROM ai.reply_log')) throw new Error('fixture context unavailable');
        return query(sql,p);
      });
    }
    choose('liposakciya_ruk',0.99);
    const result = await request('Москва');
    const writes = mocks.query.mock.calls.filter(([sql]) => sql.includes('INSERT INTO ai.price_dialog'));
    if (mode === 'no-contour') {
      expect(result.action).toBe('sent');
      expect(result.reply).toContain('700 000');
      expect(writes).toHaveLength(1);
    } else {
      expect(result).toMatchObject({ action:'draft', reply:null });
      expect(writes).toHaveLength(0);
      expect(JSON.parse(jev.mock.calls.at(-1)![1].body).state).not.toContain(ASK);
    }
  });
  it.each(['context-error', 'jev-error', 'human-pause'])('%s в продолжении не разрешает автоцену', async mode => {
    previous = { topic: 'contour_lift', action: 'sent', reply: ASK, delivered: true };
    choose('manual_review', 0.6);
    if (mode === 'jev-error') jev.mockResolvedValue({ ok: false, status: 503, text: async () => 'fixture unavailable' });
    const query = mocks.query.getMockImplementation()!;
    mocks.query.mockImplementation((sql: string, p: any[]) => {
      if (mode === 'context-error' && sql.includes('FROM ai.reply_log')) throw new Error('fixture context unavailable');
      if (mode === 'human-pause' && sql.includes('WITH msgs AS')) return { rows: [{ human: true, answered: false }] };
      return query(sql, p);
    });
    expect((await request('Москва')).action).not.toBe('sent');
  });
  it.each(['нет суммы Morpheus 8', 'Contour Lift 300.000₽ и ещё 10.000₽'])('неоднозначный DB-body %s не отправляется', async body => {
    templates[0].body = body;
    expect(await request('Contour Lift Москва')).toMatchObject({ action: 'draft', reply: null });
  });
  it.each(['disabled', 'manual', 'missing'])('доставленный вопрос затем policy=%s перечитывается', async mode => {
    previous = { topic: 'contour_lift', action: 'sent', reply: ASK, delivered: true };
    if (mode === 'disabled') templates[0].enabled = false;
    if (mode === 'manual') templates[0].autosend = false;
    if (mode === 'missing') templates.shift();
    chooseContextualContour();
    const r = await request('Москва');
    expect(r.action).toBe(mode === 'disabled' ? 'skipped' : 'draft');
    if (mode !== 'manual') expect(r.reply).toBeNull();
  });
});
describe.each(['/reply', '/try'])('%s: городской Contour после Jev', route => {
  it('точная реплика с двойным пробелом даёт ТОЛЬКО вопрос города без цены/веса', async () => {
    expect(await request('Лазерная  липосакция подбородка', route)).toMatchObject({ topic: 'contour_lift', action: 'sent', reply: ASK });
    expect(jev).toHaveBeenCalledTimes(1);
  });
  it.each([['Каспийск', '300 000'], ['Москва', '400 000']])('%s в запросе → актуальная DB-цена %s', async (city, amount) => {
    const r = await request(`Лазерная  липосакция подбородка ${city}`, route);
    expect(r).toMatchObject({ topic: 'contour_lift', action: 'sent' });
    expect(r.reply).toBe(BODY.replace('300.000₽', `${amount} ₽`));
  });
});
it.each([['Каспийск', '300 000'], ['Москва', '400 000']])('доставленный Contour-вопрос → %s не продолжает старые ноги', async (city, amount) => {
  state = { fresh: true, zones: ['legs_circular'], asked_at: new Date() };
  const q = await request('Лазерная  липосакция подбородка');
  expect(q.reply).toBe(ASK);
  // Это фикстура чтения доставки, не реальная отправка: решение само по себе её не доказывает.
  previous = { topic: q.topic, action: q.action, reply: q.reply, delivered: true };
  chooseContextualContour();
  const r = await request(city);
  expect(r).toMatchObject({ topic: 'contour_lift', action: 'sent', reply: BODY.replace('300.000₽', `${amount} ₽`) });
});
