import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const enabled = !!process.env.CONTOUR_TEST_DATABASE_URL;
vi.hoisted(() => { process.env.TYPESAFE_API_KEY = 'fixture-local-only'; });
vi.mock('../db', async () => {
  const url = process.env.CONTOUR_TEST_DATABASE_URL;
  if (!url) return { pool: { query: vi.fn(), end: vi.fn() } };
  const target = new URL(url);
  if (target.hostname !== '127.0.0.1' || target.port !== '56439' || target.pathname !== '/samaya_contour_city_test') throw new Error('Разрешена только отдельная локальная contour БД');
  const { Pool } = await import('pg');
  return { pool: new Pool({ connectionString: url }) };
});
vi.mock('../ai/telegram', () => ({ notifyNeedsReply: vi.fn(async () => ({ ok: true })), sendTelegram: vi.fn(), telegramTarget: vi.fn(), tgDispatcher: vi.fn() }));
vi.mock('../ai/telegram-replies', () => ({ rememberNotification: vi.fn() }));
import { pool } from '../db';
import router from '../routes/ai';
import { CONTOUR_CITY_CONTEXT_SQL, contextualContourCity } from '../ai/contour-city';
import { execFileSync } from 'node:child_process';
import { loadScenario, advanceScenario } from '../ai/dialog-scenario';
import { handleMessage } from '../ai/price-dialog';
import { parseAskTemplate } from '../ai/price';
const company = '10000000-0000-4000-8000-000000000091';
const other = '10000000-0000-4000-8000-000000000092';
const thread = 'contour-local-fixture';
const ASK = parseAskTemplate('').city;
const BODY = 'CONTOUR LIFT Morpheus 8 FaceTite 300.000₽\nУтверждённое описание';
let jev: ReturnType<typeof vi.fn>;
const choose = (topic: string) => jev.mockResolvedValue({ ok: true, json: async () => ({ answers: { theme: { choice: topic, confidence: 0.99 } } }) });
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
async function request(text: string, route = '/reply', scope: {thread_id?: string | null; channel?: string} = {}) {
  const h = (router as any).stack.find((s: any) => s.route?.path === route).route.stack.at(-1).handle;
  const json = vi.fn(), next = vi.fn();
  await h({ body: { text, thread_id: thread, channel: 'instagram', ...scope }, auth: { company_id: company } }, { json }, next);
  expect(next).not.toHaveBeenCalled();
  return json.mock.calls[0][0];
}
async function clean() {
  // Только собственные tenant/fixture в отдельной БД, чужие seed-строки не трогаем.
  for (const table of ['ai.dialog_scenario', 'ai.reply_log', 'ai.price_dialog', 'ai.price_zones', 'ai.reply_templates', 'instagram.messages', 'instagram.threads']) {
    await pool.query(`DELETE FROM ${table} WHERE company_id = ANY($1::uuid[])`, [[company, other]]);
  }
}
async function fullReviewCatalog() {
  // Копируем весь миграционный каталог tenant'а, сохраняя явные fixture-шаблоны.
  await pool.query(`INSERT INTO ai.reply_templates(company_id,topic,title,matcher,body,enabled,autosend,sort_order)
    SELECT DISTINCT ON (topic) $1,topic,title,matcher,body,enabled,autosend,sort_order
      FROM ai.reply_templates WHERE company_id <> ALL($2::uuid[])
      ORDER BY topic,company_id ON CONFLICT(company_id,topic) DO NOTHING`,[company,[company,other]]);
  expect((await pool.query(`SELECT topic FROM ai.reply_templates WHERE company_id=$1`,[company])).rows.length).toBeGreaterThan(10);
}
async function evidence() {
  await pool.query(`INSERT INTO ai.reply_log(company_id, channel, thread_id, incoming, topic, action, reply, created_at)
    VALUES ($1,'instagram',$2,'подбородок','contour_lift','sent',$3,now()-interval '1 minute')`, [company, thread, ASK]);
  await pool.query(`INSERT INTO instagram.messages(ig_id, company_id, thread_id, from_me, body, author_name, sent_at)
    VALUES ('delivered-question',$1,$2,true,$3,'Ассистент',now()-interval '50 seconds')`, [company, thread, ASK]);
}
describe.skipIf(!enabled)('Contour: настоящий PostgreSQL на реальных миграциях, без отправок', () => {
  beforeEach(async () => {
    await clean();
    await pool.query(`INSERT INTO instagram.threads(thread_id,company_id) VALUES ($1,$2)`, [thread, company]);
    for (const [topic, body] of [['contour_lift', BODY], ['liposakciya_ruk', ''], ['booking', 'Запись'], ['medical', 'Врач']]) {
      await pool.query(`INSERT INTO ai.reply_templates(company_id,topic,title,matcher,body,enabled,autosend) VALUES ($1,$2,$2,$2,$3,true,true)`, [company, topic, body]);
    }
    await pool.query(`INSERT INTO ai.price_zones(company_id,zone_key,title,by_weight,price_kaspiysk,price_moscow,enabled)
      VALUES ($1,'contour_lift','Contour Lift',false,300000,400000,true), ($1,'chin','старый подбородок',false,150000,200000,false)`, [company]);
    jev = vi.fn(); choose('contour_lift'); vi.stubGlobal('fetch', jev);
  });
  afterEach(() => { vi.unstubAllGlobals(); });
  afterAll(async () => { await clean(); await pool.end(); });
  it('приветствие после исторического Contour отвечает своим шаблоном, не открывая старые ноги', async () => {
    const greeting = 'Здравствуйте! Рады вас видеть 💖 Подскажите, что вас интересует — услуга, стоимость или запись?';
    await pool.query(`INSERT INTO ai.reply_templates(company_id,topic,title,matcher,body,enabled,autosend)
      VALUES ($1,'greeting','Приветствие','приветствие',$2,true,true)`, [company,greeting]);
    await evidence();
    const initial = await loadScenario(company,'instagram',thread);
    expect(initial).toMatchObject({owner:'contour',active:false});
    await pool.query(`INSERT INTO ai.price_zones(company_id,zone_key,title,by_weight,price_kaspiysk,price_moscow,enabled)
      VALUES ($1,'legs_circular','Ноги полностью',false,600000,700000,true)`, [company]);
    await pool.query(`INSERT INTO ai.price_dialog(company_id,channel,thread_id,zones,asked_at,weight)
      VALUES ($1,'instagram',$2,ARRAY['legs_circular'],now(),70)`, [company,thread]);
    const before = (await pool.query(`SELECT * FROM ai.price_dialog WHERE company_id=$1`,[company])).rows;
    choose('greeting');
    expect(await request('Здравствуйте')).toMatchObject({topic:'greeting',confidence:0.99,action:'sent',reply:greeting});
    expect(await loadScenario(company,'instagram',thread)).toMatchObject({owner:'contour',active:false});
    choose('liposakciya_ruk');
    expect(await request('Москва')).toMatchObject({action:'draft',reply:null});
    expect((await pool.query(`SELECT * FROM ai.price_dialog WHERE company_id=$1`,[company])).rows).toEqual(before);
  });
  it('review P1: проверенный contextual + захватывает Contour до следующего недоставленного города', async () => {
    const invite = 'Contour Lift: оставьте «+», чтобы узнать подробнее';
    await pool.query(`INSERT INTO ai.reply_templates(company_id,topic,title,matcher,body,enabled,autosend)
      VALUES ($1,'price_chin','старое приглашение','подбородок',$2,false,false)`,[company,invite]);
    await fullReviewCatalog();
    await pool.query(`INSERT INTO ai.reply_log(company_id,channel,thread_id,incoming,topic,confidence,action,reply,created_at)
      VALUES ($1,'instagram',$2,'подбородок','price_chin',1,'sent',$3,now()-interval '10 minutes')`,[company,thread,invite]);
    await pool.query(`INSERT INTO instagram.messages(ig_id,company_id,thread_id,from_me,body,sent_at,created_at)
      VALUES ('review-invite',$1,$2,true,$3,now()-interval '9 minutes',now()-interval '9 minutes')`,[company,thread,invite]);
    await pool.query(`INSERT INTO ai.price_zones(company_id,zone_key,title,by_weight,price_kaspiysk,price_moscow,enabled)
      VALUES ($1,'legs_circular','Ноги полностью',false,600000,700000,true)`,[company]);
    await pool.query(`INSERT INTO ai.price_dialog(company_id,channel,thread_id,zones,asked_at,weight)
      VALUES ($1,'instagram',$2,ARRAY['legs_circular'],now(),70)`,[company,thread]);
    const before = (await pool.query(`SELECT * FROM ai.price_dialog WHERE company_id=$1`,[company])).rows;
    const first = await request('+');
    expect(first).toMatchObject({topic:'contour_lift',confidence:1,action:'sent',reply:ASK});
    const owner = await loadScenario(company,'instagram',thread);
    expect((await pool.query(`SELECT topic,action,reply FROM ai.reply_log WHERE company_id=$1 ORDER BY created_at DESC LIMIT 1`,[company])).rows[0])
      .toEqual({topic:'contour_lift',action:'sent',reply:ASK});
    choose('liposakciya_ruk');
    const spy = vi.spyOn(pool,'query');
    try {
      const second = await request('Москва');
      expect({owner:owner.owner,second,writes:spy.mock.calls.filter(([sql]) => typeof sql==='string' && sql.includes('INSERT INTO ai.price_dialog')).length})
        .toMatchObject({owner:'contour',second:{action:'draft',reply:null},writes:0});
    } finally {spy.mockRestore();}
    expect((await pool.query(`SELECT * FROM ai.price_dialog WHERE company_id=$1`,[company])).rows).toEqual(before);
  });
  it('review P1: исторический bootstrap не продолжает Contour после более нового medical draft', async () => {
    await fullReviewCatalog();
    await pool.query(`INSERT INTO ai.reply_log(company_id,channel,thread_id,incoming,topic,confidence,action,reply,created_at)
      VALUES ($1,'instagram',$2,'подбородок','contour_lift',0.99,'sent',$3,now()-interval '10 minutes'),
        ($1,'instagram',$2,'Можно при диабете?','medical',0.99,'draft','Врач',now()-interval '1 minute')`,[company,thread,ASK]);
    await pool.query(`INSERT INTO instagram.messages(ig_id,company_id,thread_id,from_me,body,sent_at,created_at)
      VALUES ('review-historical-question',$1,$2,true,$3,now()-interval '9 minutes',now()-interval '9 minutes')`,[company,thread,ASK]);
    jev.mockImplementation(async (_url: string, init: any) => {
      const context = JSON.parse(init.body).state.includes('"expectedField":"city"');
      return {ok:true,json:async()=>({answers:{theme:{choice:context?'contour_lift':'manual_review',confidence:0.99}}})};
    });
    const r = await request('Москва');
    expect({r,owner:await loadScenario(company,'instagram',thread)})
      .toMatchObject({r:{action:'draft',reply:null},owner:{owner:'contour',active:false}});
    expect((await pool.query(`SELECT action,reply FROM ai.reply_log WHERE company_id=$1 ORDER BY created_at DESC LIMIT 1`,[company])).rows[0])
      .toEqual({action:'draft',reply:null});
  });
  it.each(['medical','booking','liposakciya_ruk'])('review P2: явный disabled %s прерывает текущий Contour, но остаётся skipped', async topic => {
    await fullReviewCatalog();
    const q = await request('подбородок');
    await pool.query(`INSERT INTO instagram.messages(ig_id,company_id,thread_id,from_me,body,author_name,sent_at)
      VALUES ('review-current-question',$1,$2,true,$3,'Ассистент',now())`,[company,thread,q.reply]);
    await pool.query(`INSERT INTO ai.price_zones(company_id,zone_key,title,by_weight,price_kaspiysk,price_moscow,enabled)
      VALUES ($1,'legs_circular','Ноги полностью',false,600000,700000,true)`,[company]);
    await pool.query(`INSERT INTO ai.price_dialog(company_id,channel,thread_id,zones,asked_at,weight)
      VALUES ($1,'instagram',$2,ARRAY['legs_circular'],now(),70)`,[company,thread]);
    await pool.query(`UPDATE ai.reply_templates SET enabled=false WHERE company_id=$1 AND topic=$2`,[company,topic]);
    choose(topic);
    const text = ({medical:'Можно при диабете?',booking:'Запишите меня',liposakciya_ruk:'руки Москва'})[topic]!;
    const first = await request(text);
    const owner = await loadScenario(company,'instagram',thread);
    expect(first).toMatchObject({topic,confidence:0.99,action:'skipped',reply:null});
    expect((await pool.query(`SELECT topic,action,reply FROM ai.reply_log WHERE company_id=$1 ORDER BY created_at DESC LIMIT 1`,[company])).rows[0])
      .toEqual({topic,action:'skipped',reply:null});
    jev.mockImplementation(async (_url: string, init: any) => {
      const context = JSON.parse(init.body).state.includes('"expectedField":"city"');
      return {ok:true,json:async()=>({answers:{theme:{choice:context?'contour_lift':'manual_review',confidence:0.99}}})};
    });
    const second = await request('Москва');
    expect({owner:owner.owner,second}).toMatchObject({owner:topic==='liposakciya_ruk'?'legacy':'other',second:{reply:null}});
    expect(second.action).not.toBe('sent');
    const states = (await pool.query(`SELECT city,quoted_at FROM ai.price_dialog WHERE company_id=$1`,[company])).rows;
    expect(states).toEqual(topic==='liposakciya_ruk' ? [] : [{city:null,quoted_at:null}]);
  });
  it('review: пассивный bootstrap переживает короткий город и оживает только от нового явного Contour', async () => {
    await fullReviewCatalog();
    await evidence();
    const passive = await loadScenario(company,'instagram',thread);
    expect(passive).toMatchObject({owner:'contour',active:false});
    choose('contour_lift');
    expect(await request('Москва')).toMatchObject({confidence:0.99,action:'draft',reply:null});
    const stillPassive = await loadScenario(company,'instagram',thread);
    expect(stillPassive).toMatchObject({owner:'contour',active:false});
    expect(BigInt(stillPassive.version)).toBeGreaterThan(BigInt(passive.version));
    const q = await request('Contour Lift');
    expect(q).toMatchObject({topic:'contour_lift',confidence:0.99,action:'sent',reply:ASK});
    expect(await loadScenario(company,'instagram',thread)).toMatchObject({owner:'contour',active:true});
    await pool.query(`INSERT INTO instagram.messages(ig_id,company_id,thread_id,from_me,body,author_name,sent_at)
      VALUES ('review-reactivated-question',$1,$2,true,$3,'Ассистент',now())`,[company,thread,q.reply]);
    chooseContextualContour();
    expect(await request('Москва')).toMatchObject({topic:'contour_lift',confidence:0.99,action:'sent',reply:BODY.replace('300.000₽','400 000 ₽')});
  });
  it('review: голый город с уверенным Jev Contour не захватывает legacy owner', async () => {
    await fullReviewCatalog();
    const initial = await loadScenario(company,'instagram',thread);
    choose('contour_lift');
    expect(await request('Москва')).toMatchObject({topic:'contour_lift',confidence:0.99,action:'draft',reply:null});
    expect(await loadScenario(company,'instagram',thread)).toMatchObject({owner:'legacy'});
    expect(initial.owner).toBe('legacy');
  });
  it('P1a: старый вопрос ног T-60 не доставляет новое Contour-решение T', async () => {
    await pool.query(`INSERT INTO ai.reply_log(company_id,channel,thread_id,incoming,topic,action,reply,created_at)
      VALUES ($1,'instagram',$2,'ноги','liposakciya_ruk','sent',$3,now()-interval '61 seconds'),
             ($1,'instagram',$2,'подбородок','contour_lift','sent',$3,now())`, [company,thread,ASK]);
    await pool.query(`INSERT INTO instagram.messages(ig_id,company_id,thread_id,from_me,body,sent_at,created_at)
      VALUES ('old-legs-city-question',$1,$2,true,$3,now()-interval '60 seconds',now()-interval '60 seconds')`, [company,thread,ASK]);
    const result = await pool.query(CONTOUR_CITY_CONTEXT_SQL,[company,'instagram',thread]);
    expect(result.rows[0].delivered).toBe(false);
    expect(await contextualContourCity(company,'instagram',thread,'Москва')).toBe('undelivered');
    await pool.query(`INSERT INTO ai.price_zones(company_id,zone_key,title,by_weight,price_kaspiysk,price_moscow,enabled)
      VALUES ($1,'legs_circular','Ноги полностью',false,600000,700000,true)`,[company]);
    await pool.query(`INSERT INTO ai.price_dialog(company_id,channel,thread_id,zones,asked_at,weight)
      VALUES ($1,'instagram',$2,ARRAY['legs_circular'],now(),70)`,[company,thread]);
    const before = await pool.query(`SELECT * FROM ai.price_dialog WHERE company_id=$1`,[company]);
    const sqlCalls = vi.spyOn(pool, 'query');
    choose('liposakciya_ruk');
    try {
      const response = await request('Москва');
      const writes = sqlCalls.mock.calls.filter(([sql]) => typeof sql === 'string' && sql.includes('INSERT INTO ai.price_dialog'));
      expect({ response, stateWrites:writes.length }).toMatchObject({ response:{ action:'draft',reply:null }, stateWrites:0 });
    } finally { sqlCalls.mockRestore(); }
    expect((await pool.query(`SELECT * FROM ai.price_dialog WHERE company_id=$1`,[company])).rows).toEqual(before.rows);
  });
  it.each([false, true])('P1: два хода с настоящим logDecision, transient SQL=%s', async transient => {
    await request('подбородок');
    await pool.query(`INSERT INTO ai.price_zones(company_id,zone_key,title,by_weight,price_kaspiysk,price_moscow,enabled)
      VALUES ($1,'legs_circular','Ноги полностью',false,600000,700000,true)`, [company]);
    await pool.query(`INSERT INTO ai.price_dialog(company_id,channel,thread_id,zones,asked_at,weight)
      VALUES ($1,'instagram',$2,ARRAY['legs_circular'],now(),70)`, [company,thread]);
    const before = (await pool.query(`SELECT * FROM ai.price_dialog WHERE company_id=$1`, [company])).rows;
    choose('liposakciya_ruk');
    const original = pool.query.bind(pool);
    const spy = vi.spyOn(pool, 'query');
    spy.mockImplementation(((sql: string, p: any[]) => {
      if (transient && sql === CONTOUR_CITY_CONTEXT_SQL) throw new Error('fixture transient context SQL');
      return original(sql,p);
    }) as any);
    try {
      expect(await request('Москва')).toMatchObject({ topic:'liposakciya_ruk',action:'draft',reply:null });
      const log = await original(`SELECT topic,action,reply FROM ai.reply_log WHERE company_id=$1 ORDER BY created_at DESC LIMIT 1`, [company]);
      expect(log.rows[0]).toEqual({topic:'liposakciya_ruk',action:'draft',reply:null});
      transient = false;
      expect(await request('Москва')).toMatchObject({action:'draft',reply:null});
      expect(spy.mock.calls.filter(([sql]) => typeof sql === 'string' && sql.includes('INSERT INTO ai.price_dialog'))).toHaveLength(0);
    } finally { spy.mockRestore(); }
    expect((await pool.query(`SELECT * FROM ai.price_dialog WHERE company_id=$1`, [company])).rows).toEqual(before);
  });
  it('owner переживает отдельный процесс, manual_review и утрату reply_log', async () => {
    await request('подбородок');
    const s = await loadScenario(company,'instagram',thread);
    expect(s.owner).toBe('contour');
    await pool.query(`INSERT INTO ai.price_zones(company_id,zone_key,title,by_weight,price_kaspiysk,price_moscow,enabled)
      VALUES ($1,'legs_circular','Ноги полностью',false,600000,700000,true)`,[company]);
    await pool.query(`INSERT INTO ai.price_dialog(company_id,channel,thread_id,zones,asked_at,weight)
      VALUES ($1,'instagram',$2,ARRAY['legs_circular'],now(),70)`,[company,thread]);
    const priorState = (await pool.query(`SELECT * FROM ai.price_dialog WHERE company_id=$1`,[company])).rows;
    const restarted = JSON.parse(execFileSync('/opt/homebrew/opt/node@20/bin/node',
      ['node_modules/tsx/dist/cli.mjs','src/__tests__/fixtures/scenario-restart.ts',company,thread],
      { env:{...process.env,DATABASE_URL:process.env.CONTOUR_TEST_DATABASE_URL!,JWT_SECRET:'fixture-local-only-secret-32-characters'},encoding:'utf8' }));
    expect(restarted.before).toMatchObject({owner:'contour',version:s.version});
    expect(restarted.decision).toMatchObject({topic:'liposakciya_ruk',action:'draft',reply:null});
    expect(restarted.after.owner).toBe('contour');
    expect((await pool.query(`SELECT * FROM ai.price_dialog WHERE company_id=$1`,[company])).rows).toEqual(priorState);
    await pool.query(`DELETE FROM ai.reply_log WHERE company_id=$1`,[company]);
    choose('manual_review');
    expect(await request('Москва')).toMatchObject({action:'draft',reply:null});
    expect((await loadScenario(company,'instagram',thread)).owner).toBe('contour');
  });
  it.each(['belly','arms','legs_circular','medical','booking'])('явное новое намерение %s переключает owner без старых ног', async key => {
    await request('подбородок');
    await pool.query(`INSERT INTO ai.price_zones(company_id,zone_key,title,by_weight,price_kaspiysk,price_moscow,enabled)
      VALUES ($1,'legs_circular','Ноги полностью',false,600000,700000,true),
        ($1,'belly','Живот',false,200000,250000,true),($1,'arms','Руки',false,150000,180000,true)`,[company]);
    await pool.query(`INSERT INTO ai.price_dialog(company_id,channel,thread_id,zones,asked_at,weight)
      VALUES ($1,'instagram',$2,ARRAY['legs_circular'],now(),70)`,[company,thread]);
    const isService = ['belly','arms','legs_circular'].includes(key);
    choose(isService ? 'liposakciya_ruk' : key);
    const text = ({belly:'живот Москва',arms:'руки Москва',legs_circular:'ноги полностью Москва',medical:'Можно при диабете?',booking:'Запишите меня'} as any)[key];
    const r = await request(text);
    expect(r.topic).toBe(isService ? 'liposakciya_ruk' : key);
    expect((await loadScenario(company,'instagram',thread)).owner).toBe(isService ? 'legacy' : 'other');
    if (isService) {
      expect(r.action).toBe('sent');
      const state = (await pool.query(`SELECT zones,weight FROM ai.price_dialog WHERE company_id=$1`,[company])).rows[0];
      expect(state.zones).toEqual([key]);
      expect(state.weight).toBeNull();
      if (key !== 'legs_circular') expect(r.reply).not.toContain('700 000');
    } else {
      choose('liposakciya_ruk');
      expect(await request('Москва')).toMatchObject({action:'draft',reply:null});
    }
  });
  it('обычный LL без Contour продолжает активные ноги 700k', async () => {
    await pool.query(`INSERT INTO ai.price_zones(company_id,zone_key,title,by_weight,price_kaspiysk,price_moscow,enabled)
      VALUES ($1,'legs_circular','Ноги полностью',false,600000,700000,true)`,[company]);
    await pool.query(`INSERT INTO ai.price_dialog(company_id,channel,thread_id,zones,asked_at,weight)
      VALUES ($1,'instagram',$2,ARRAY['legs_circular'],now(),70)`,[company,thread]);
    const r = await request('Москва');
    expect(r.action).toBe('sent'); expect(r.reply).toContain('700 000');
  });
  it('/try не пишет production owner даже с реальным thread_id', async () => {
    await request('подбородок','/try');
    expect((await pool.query(`SELECT * FROM ai.dialog_scenario WHERE company_id=$1`,[company])).rows).toHaveLength(0);
  });
  it('TTL истёкшего Contour не возвращает старый LL', async () => {
    await request('подбородок');
    await pool.query(`UPDATE ai.dialog_scenario SET activated_at=now()-interval '2 days',expires_at=now()-interval '1 day' WHERE company_id=$1`,[company]);
    choose('liposakciya_ruk');
    expect(await request('Москва')).toMatchObject({action:'draft',reply:null});
    expect((await loadScenario(company,'instagram',thread)).owner).toBe('contour');
  });
  it.each(['missing-table','empty','malformed','foreign-tenant','foreign-thread','unknown-owner'])('недостоверный owner %s fail closed без price writes', async mode => {
    await request('подбородок');
    const original = pool.query.bind(pool);
    const spy = vi.spyOn(pool,'query');
    spy.mockImplementation((async (sql: string,p: any[]) => {
      if (sql.includes('FROM ai.dialog_scenario') && sql.startsWith('SELECT company_id')) {
        if (mode === 'missing-table') throw Object.assign(new Error('relation does not exist'),{code:'42P01'});
        const result = await original(sql,p);
        if (mode === 'empty') result.rows=[];
        if (mode === 'malformed') result.rows[0].version='NaN';
        if (mode === 'foreign-tenant') result.rows[0].company_id=other;
        if (mode === 'foreign-thread') result.rows[0].thread_id='other';
        if (mode === 'unknown-owner') result.rows[0].owner='unknown';
        return result;
      }
      return original(sql,p);
    }) as any);
    try {
      choose('liposakciya_ruk');
      expect(await request('Москва')).toMatchObject({action:'draft',reply:null});
      expect(spy.mock.calls.some(([sql]) => typeof sql==='string' && sql.includes('INSERT INTO ai.price_dialog'))).toBe(false);
    } finally { spy.mockRestore(); }
    expect((await loadScenario(company,'instagram',thread)).owner).toBe('contour');
  });
  it.each(['disabled','missing','draft','low-confidence','manual-review'])('новый Contour %s не отдаёт следующий город старым ногам', async mode => {
    await pool.query(`INSERT INTO ai.price_zones(company_id,zone_key,title,by_weight,price_kaspiysk,price_moscow,enabled)
      VALUES ($1,'legs_circular','Ноги полностью',false,600000,700000,true)`,[company]);
    await pool.query(`INSERT INTO ai.price_dialog(company_id,channel,thread_id,zones,asked_at,weight)
      VALUES ($1,'instagram',$2,ARRAY['legs_circular'],now(),70)`,[company,thread]);
    if (mode==='disabled') await pool.query(`UPDATE ai.reply_templates SET enabled=false WHERE company_id=$1 AND topic='contour_lift'`,[company]);
    if (mode==='missing') await pool.query(`DELETE FROM ai.reply_templates WHERE company_id=$1 AND topic='contour_lift'`,[company]);
    if (mode==='draft') await pool.query(`UPDATE ai.reply_templates SET autosend=false WHERE company_id=$1 AND topic='contour_lift'`,[company]);
    if (mode==='manual-review') choose('manual_review');
    if (mode==='low-confidence') jev.mockResolvedValue({ok:true,json:async()=>({answers:{theme:{choice:'contour_lift',confidence:0.6}}})});
    const first = await request('подбородок');
    expect(first.action).toBe(mode==='disabled' ? 'skipped' : 'draft');
    if (mode==='low-confidence') expect(first.confidence).toBe(0.6);
    choose('liposakciya_ruk');
    expect(await request('Москва')).toMatchObject({action:'draft',reply:null});
    expect((await loadScenario(company,'instagram',thread)).owner).not.toBe('legacy');
    expect((await pool.query(`SELECT city,quoted_at FROM ai.price_dialog WHERE company_id=$1`,[company])).rows[0]).toEqual({city:null,quoted_at:null});
  });
  it('legacy bootstrap: Contour старше delivery TTL не оживляет fresh ноги', async () => {
    await pool.query(`INSERT INTO ai.reply_log(company_id,channel,thread_id,incoming,topic,action,reply,created_at)
      VALUES ($1,'instagram',$2,'подбородок','contour_lift','sent',$3,now()-interval '31 minutes')`,[company,thread,ASK]);
    await pool.query(`INSERT INTO ai.price_zones(company_id,zone_key,title,by_weight,price_kaspiysk,price_moscow,enabled)
      VALUES ($1,'legs_circular','Ноги полностью',false,600000,700000,true)`,[company]);
    await pool.query(`INSERT INTO ai.price_dialog(company_id,channel,thread_id,zones,asked_at,weight)
      VALUES ($1,'instagram',$2,ARRAY['legs_circular'],now(),70)`,[company,thread]);
    choose('liposakciya_ruk');
    expect(await request('Москва')).toMatchObject({action:'draft',reply:null});
    expect((await loadScenario(company,'instagram',thread)).owner).toBe('contour');
  });
  it('прямой legacy writer без token тоже не пишет поверх Contour-владельца', async () => {
    await request('подбородок');
    await pool.query(`INSERT INTO ai.price_zones(company_id,zone_key,title,by_weight,price_kaspiysk,price_moscow,enabled)
      VALUES ($1,'legs_circular','Ноги полностью',false,600000,700000,true)`,[company]);
    await expect(handleMessage({companyId:company,channel:'instagram',threadId:thread,text:'ноги полностью Москва',fresh:true})).rejects.toThrow();
    expect((await pool.query(`SELECT * FROM ai.price_dialog WHERE company_id=$1`,[company])).rows).toHaveLength(0);
  });
  it.each([{channel:'unknown'}, {thread_id:''}, {thread_id:null}])('неизвестный или пустой scope %j fail closed', async scope => {
    expect(await request('Contour Lift Москва','/reply',scope)).toMatchObject({action:'draft',reply:null});
    expect((await pool.query(`SELECT * FROM ai.dialog_scenario WHERE company_id=$1`,[company])).rows).toHaveLength(0);
  });
  it('реально отсутствующая таблица сценариев даёт safe draft, восстановление сохраняет owner', async () => {
    await request('подбородок');
    await pool.query(`ALTER TABLE ai.dialog_scenario RENAME TO dialog_scenario_fixture_offline`);
    try {
      choose('liposakciya_ruk');
      expect(await request('Москва')).toMatchObject({action:'draft',reply:null});
      expect((await pool.query(`SELECT * FROM ai.price_dialog WHERE company_id=$1`,[company])).rows).toHaveLength(0);
    } finally {await pool.query(`ALTER TABLE ai.dialog_scenario_fixture_offline RENAME TO dialog_scenario`);}
    expect(await request('Москва')).toMatchObject({action:'draft',reply:null});
    expect((await loadScenario(company,'instagram',thread)).owner).toBe('contour');
  });
  it('одновременные PG CAS имеют одного победителя и одну новую version', async () => {
    const s = await loadScenario(company,'instagram',thread);
    const results = await Promise.allSettled([advanceScenario(s,'contour',true),advanceScenario(s,'legacy',true)]);
    expect(results.filter(r => r.status==='fulfilled')).toHaveLength(1);
    expect(results.filter(r => r.status==='rejected')).toHaveLength(1);
    const winner = results.find(r => r.status==='fulfilled') as PromiseFulfilledResult<Awaited<ReturnType<typeof advanceScenario>>>;
    expect(await loadScenario(company,'instagram',thread)).toMatchObject({owner:winner.value.owner,version:winner.value.version});
    expect(winner.value.version).toBe('2');
  });
  it('concurrent CAS: позднее решение LL не меняет нового Contour-владельца', async () => {
    const old = await loadScenario(company,'instagram',thread);
    const newer = await advanceScenario(old,'contour',true);
    await expect(advanceScenario(old,'legacy',true)).rejects.toThrow();
    expect(await loadScenario(company,'instagram',thread)).toMatchObject({owner:'contour',version:newer.version});
  });
  it('concurrent поздний price write fenced по действительной PG version', async () => {
    const s = await advanceScenario(await loadScenario(company,'instagram',thread),'legacy',false);
    await pool.query(`INSERT INTO ai.price_zones(company_id,zone_key,title,by_weight,price_kaspiysk,price_moscow,enabled)
      VALUES ($1,'legs_circular','Ноги полностью',false,600000,700000,true)`,[company]);
    let release!: () => void, entered!: () => void;
    const gate = new Promise<void>(r => {release=r;});
    const arrived = new Promise<void>(r => {entered=r;});
    const original = pool.query.bind(pool);
    const spy = vi.spyOn(pool,'query');
    spy.mockImplementation((async (sql: string,p: any[]) => {
      if (sql.includes('INSERT INTO ai.price_dialog')) {entered(); await gate;}
      return original(sql,p);
    }) as any);
    const pending = handleMessage({companyId:company,channel:'instagram',threadId:thread,text:'ноги полностью Москва',fresh:true,scenarioVersion:s.version});
    // Сразу присоединяем rejection-handler, чтобы задержанная запись не была unhandled.
    const outcome = pending.then(() => null, e => e);
    try {
      await arrived;
      await advanceScenario(s,'contour',true);
      release();
      expect(await outcome).toBeInstanceOf(Error);
      expect((await original(`SELECT * FROM ai.price_dialog WHERE company_id=$1`,[company])).rows).toHaveLength(0);
      expect((await loadScenario(company,'instagram',thread)).owner).toBe('contour');
    } finally {release();spy.mockRestore();}
  });
  it.each(['provider-old', 'db-old', 'equal-decision'])('P1a: %s не доказывает новое исходящее', async mode => {
    await evidence();
    if (mode === 'provider-old') await pool.query(`UPDATE instagram.messages SET sent_at=now()-interval '61 seconds',created_at=now() WHERE company_id=$1`,[company]);
    if (mode === 'db-old') await pool.query(`UPDATE instagram.messages SET sent_at=now(),created_at=now()-interval '61 seconds' WHERE company_id=$1`,[company]);
    if (mode === 'equal-decision') await pool.query(`UPDATE instagram.messages SET sent_at=l.created_at,created_at=l.created_at FROM ai.reply_log l WHERE instagram.messages.company_id=$1 AND l.company_id=$1`,[company]);
    expect((await pool.query(CONTOUR_CITY_CONTEXT_SQL,[company,'instagram',thread])).rows[0].delivered).toBe(false);
  });
  it.each(['/reply','/try'])('%s: точная реплика без города — только вопрос', async route => {
    expect(await request('Лазерная  липосакция подбородка', route)).toMatchObject({ topic: 'contour_lift', action: 'sent', reply: ASK });
  });
  it.each([['Каспийск','300 000'],['Москва','400 000']])('PG последовательность: вопрос → доставка-фикстура → %s', async (city, amount) => {
    const q = await request('Лазерная  липосакция подбородка');
    expect(q.reply).toBe(ASK);
    expect(await contextualContourCity(company,'instagram',thread,city)).toBe('undelivered');
    // Локальные fixture-данные доставки, ни одного вызова провайдера/канала.
    await pool.query(`INSERT INTO instagram.messages(ig_id,company_id,thread_id,from_me,body,author_name,sent_at) VALUES ('actual-local-fixture',$1,$2,true,$3,'Ассистент',now())`, [company,thread,q.reply]);
    chooseContextualContour();
    const r = await request(city);
    expect(r).toMatchObject({ topic:'contour_lift',action:'sent',reply:BODY.replace('300.000₽',`${amount} ₽`) });
  });
  it.each([{ zones: ['legs_circular'] }, { zones: ['chin'] }, { zones: ['contour_lift', 'belly'] }])('доставленный Contour-вопрос заменяет stale $zones', async ({ zones }) => {
    await pool.query(`INSERT INTO ai.price_dialog(company_id,channel,thread_id,zones,asked_at,weight) VALUES ($1,'instagram',$2,$3,now(),70)`,[company,thread,zones]);
    const q=await request('Лазерная  липосакция подбородка');
    await pool.query(`INSERT INTO instagram.messages(ig_id,company_id,thread_id,from_me,body,author_name,sent_at) VALUES ('replace-local-fixture',$1,$2,true,$3,'Ассистент',now())`,[company,thread,q.reply]);
    chooseContextualContour();
    expect(await request('Москва')).toMatchObject({topic:'contour_lift',action:'sent',reply:BODY.replace('300.000₽','400 000 ₽')});
  });
  it.each(['missing','disabled','changed'])('актуальная DB-цена: %s', async mode => {
    if (mode === 'missing') await pool.query(`DELETE FROM ai.price_zones WHERE company_id=$1 AND zone_key='contour_lift'`,[company]);
    if (mode === 'disabled') await pool.query(`UPDATE ai.price_zones SET enabled=false WHERE company_id=$1 AND zone_key='contour_lift'`,[company]);
    if (mode === 'changed') await pool.query(`UPDATE ai.price_zones SET price_moscow=456789 WHERE company_id=$1 AND zone_key='contour_lift'`,[company]);
    const r=await request('Contour Lift Москва');
    expect(r).toMatchObject(mode==='changed' ? { action:'sent',reply:BODY.replace('300.000₽','456 789 ₽') } : { action:'draft',reply:null });
  });
  it.each(['valid','draft','no-outgoing','later-outgoing','expired-log','expired-outgoing','old-outgoing','other-message-tenant','other-log-tenant','other-channel','later-medical'])('реальный контекст SQL: %s', async mode => {
    await evidence();
    if(mode==='draft') await pool.query(`UPDATE ai.reply_log SET action='draft' WHERE company_id=$1`,[company]);
    if(mode==='no-outgoing') await pool.query(`DELETE FROM instagram.messages WHERE company_id=$1`,[company]);
    if(mode==='later-outgoing') await pool.query(`INSERT INTO instagram.messages(ig_id,company_id,thread_id,from_me,body,sent_at) VALUES ('later',$1,$2,true,'другая услуга',now())`,[company,thread]);
    if(mode==='expired-log') await pool.query(`UPDATE ai.reply_log SET created_at=now()-interval '31 minutes' WHERE company_id=$1`,[company]);
    if(mode==='expired-outgoing') await pool.query(`UPDATE instagram.messages SET sent_at=now()-interval '31 minutes' WHERE company_id=$1`,[company]);
    if(mode==='old-outgoing') await pool.query(`UPDATE instagram.messages SET sent_at=now()-interval '5 minutes' WHERE company_id=$1`,[company]);
    if(mode==='other-message-tenant') await pool.query(`UPDATE instagram.messages SET company_id=$2 WHERE company_id=$1`,[company,other]);
    if(mode==='other-log-tenant') await pool.query(`UPDATE ai.reply_log SET company_id=$2 WHERE company_id=$1`,[company,other]);
    if(mode==='other-channel') await pool.query(`UPDATE ai.reply_log SET channel='try' WHERE company_id=$1`,[company]);
    if(mode==='later-medical') await pool.query(`INSERT INTO ai.reply_log(company_id,channel,thread_id,incoming,topic,action,reply) VALUES ($1,'instagram',$2,'медицина','medical','draft','врач')`,[company,thread]);
    const result=await contextualContourCity(company,'instagram',thread,'Москва');
    if(mode==='valid') expect(result).toEqual({topic:'contour_lift',previousQuestion:ASK,expectedField:'city'});
    else if (['draft','no-outgoing','later-outgoing','expired-outgoing','old-outgoing','other-message-tenant'].includes(mode)) expect(result).toBe('undelivered');
    else expect(result).toBeNull();
    const rows=await pool.query(CONTOUR_CITY_CONTEXT_SQL,[company,'instagram',thread]);
    expect(rows.rows.length).toBeLessThanOrEqual(1);
  });
});
