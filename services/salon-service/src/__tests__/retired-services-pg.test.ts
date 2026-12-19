import { it, vi, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { Client } from 'pg';
import { pool } from '../db';
import { loadZoneCatalog } from '../ai/price-dialog';
import { contourCityDecision } from '../ai/contour-city';
import { loadTemplates } from '../ai/classifier';
import { checkedDecision } from '../ai/reply-safety';
import router from '../routes/ai';

vi.mock('../db', () => ({ pool: { query: vi.fn() } }));
const url = process.env.RETIRE_TEST_DATABASE_URL;
const company = '00000000-0000-0000-0000-000000000001';
const otherCompany = '10000000-0000-4000-8000-000000000094';

it.skipIf(!url)('094: каталог, замена и ручной код на реальном SQL без сетевой отправки', async () => {
  expect(url).toBe('postgresql://atomic_fixture@127.0.0.1:55629/samaya_retire_test');
  const db = new Client({ connectionString: url });
  await db.connect();
  vi.mocked(pool.query).mockImplementation(db.query.bind(db) as typeof pool.query);
  try {
    await db.query(`BEGIN; CREATE SCHEMA ai;
      CREATE TABLE ai.retired_services(company_id uuid, zone_key text, title text, aliases text[], replacement_key text);
      CREATE TABLE ai.reply_templates(company_id uuid, topic text, body text, title text, matcher text, shortcut text, sort_order int, enabled boolean, autosend boolean, id uuid);
      CREATE TABLE ai.price_zones(company_id uuid, zone_key text, enabled boolean, price_kaspiysk numeric, price_moscow numeric, by_weight boolean, title text, note text, sort_order int);
      CREATE TABLE ai.price_steps(company_id uuid, zone_key text, max_weight int, price_kaspiysk int, price_moscow int, sort_order int);
      INSERT INTO ai.retired_services VALUES ('${company}','chin','подбородок',ARRAY['овал лица'],'contour_lift'), ('${company}','old','Старая услуга','{}',NULL);
      INSERT INTO ai.price_zones VALUES ('${company}','chin',true,150000,200000,false), ('${company}','old',true,150000,200000,false),
        ('${company}','contour_lift',true,315000,420000,false), ('${company}','holka',false,150000,200000,false);
      INSERT INTO ai.reply_templates(company_id,topic,body,shortcut,enabled,autosend) VALUES
        ('${otherCompany}','contour_lift','CONTOUR LIFT (Morpheus 8) 300.000₽','5',true,true),
        ('${company}','contour_lift','CONTOUR LIFT (Morpheus 8) 300.000₽','5',true,true),
        ('${company}','price_chin','150 000 ₽','3',true,true), ('${company}','other','{цена:holka}','4',true,true),
        ('${company}','price_old','Цена 200 000 ₽','6',true,true);`);
    await db.query(readFileSync('../../database/migrations/094_ai_retired_replies.sql','utf8'));
    expect((await db.query('SELECT body FROM ai.reply_templates WHERE company_id=$1', [otherCompany])).rows)
      .toEqual([{ body: 'CONTOUR LIFT (Morpheus 8) 300.000₽' }]);
    expect([...(await loadZoneCatalog(company)).keys()]).toEqual(['contour_lift']);
    const templates = await loadTemplates(company);
    expect(templates.map(t => t.topic).sort()).toEqual(['contour_lift','other']);
    const template = templates.find(t => t.topic === 'contour_lift')!;
    const d = { ok: true, template, action: 'sent' as const, topic: template.topic, reply: null, reason: null, confidence: 1 };
    for (const [city,price] of [['Москва','420 000 ₽'],['Каспийск','315 000 ₽']]) {
      const answer = await checkedDecision(company, await contourCityDecision(company, 'подбородок ' + city, d));
      expect(answer.reply).toBe('CONTOUR LIFT (Morpheus 8) ' + price);
    }
    const handler = (router as any).stack.find((s: any) => s.route?.path === '/shortcut/:code').route.stack.at(-1).handle;
    const shortcut = async (code: string) => {
      const json = vi.fn(), next = vi.fn();
      await handler({ params: { code }, auth: { company_id: company } }, { json }, next);
      if (next.mock.calls.length) throw next.mock.calls[0][0];
      return json.mock.calls[0][0].text;
    };
    for (const code of ['3','4','6']) await expect(shortcut(code)).rejects.toMatchObject({code:'unsafe_reply'});
    expect(await shortcut('5')).toBe('CONTOUR LIFT (Morpheus 8) Каспийск — 315 000 ₽ / Москва — 420 000 ₽');
    // Сумма Каспийска сама по себе допустима, но не для Москвы.
    await db.query(`UPDATE ai.price_zones SET price_kaspiysk=300000, price_moscow=400000 WHERE zone_key='contour_lift'`);
    const unsafe = async (text: string) => (await db.query('SELECT ai.reply_is_unsafe($1,$2) AS blocked', [company, text])).rows[0].blocked;
    for (const price of ['90к', '90 тыс', '90 тысяч', '90 000']) {
      const swapped = `Руки — ${price}\nМосква — 300 000 ₽\nКаспийск — 400 000 ₽\nContour Lift`;
      const correct = `Руки — ${price}\nМосква — 400 000 ₽\nКаспийск — 300 000 ₽\nContour Lift`;
      expect.soft(await unsafe(swapped), swapped).toBe(true);
      expect.soft(await unsafe(correct), correct).toBe(false);
    }
    for (const text of [
      'Москва — 300 000 ₽\nКаспийск — 400 000 ₽\nПроцедура: Contour Lift',
      '400к — Каспийск / 300 т.р. — МСК\nКонтур Лифт',
      'Москва: 300 тыс.\nContour Lift\nКаспийск: 300к',
      'Москва:\n150000 ₽\nContour Lift',
      'В Москве сто пятьдесят тысяч рублей\nContour Lift',
      'Руки — 150000 ₽\nМосква — 300к\nКаспийск — 400к\nContour Lift',
      'МСК 300к / Каспийск 400 тыс.\nКонтур Лифт',
      'Контур Лифт\nМСК 300к / Каспийск 400 тыс.',
      'В Каспийске работает клиника\nContour Lift в Казани стоит 300000 ₽',
      'Contour Lift в Москве стоит 300 000 ₽',
      'Contour Lift в Москве стоит 150 тыс. ₽',
      'Contour Lift в Москве по действующему прайсу обойдётся в 300 тысяч рублей',
      'Contour Lift\nВ Москве сейчас будет 300к',
      'Contour Lift 300 т.р. с учётом скидки в Москве',
      'Contour Lift Москва и Каспийск — 300000 ₽',
      'Contour Lift в Казани стоит 300000 ₽',
      'Москва:\nContour Lift стоит 300000 ₽',
      'Contour Lift в Москве стоит сто пятьдесят тысяч рублей',
      'Contour Lift в Москве стоит 150тыс.руб.',
      'Contour Lift в Москве стоит 150тысруб',
      'Contour Lift в Москве стоит 150рублей',
      'Contour Lift (Morpheus 8) в Москве стоит сто пятьдесят тысяч рублей',
      'Contour Lift в Москве стоит 400 тыс. ₽, в Каспийске стоит 400 тыс. ₽',
      'Contour Lift Москва — 300 000 ₽',
      'Contour Lift Москва 400000 Каспийск 400000',
      'Contour Lift (лазерная липосакция средней, нижней трети и шеи, Morpheus 8) 150.000₽',
      'Москва — Contour Lift 300 000 ₽',
      'Contour Lift Москва — 400000, Каспийск — 400000',
      'Contour Lift\nМосква:\n300 000 ₽',
      'Contour Lift\nМосква — 150 000 ₽',
      'Контур Лифт: Каспийск — 400.000 ₽',
      'Contour Lift Москва: 400000 / Каспийск: 400,000',
      'Contour Lift\nКаспийск — 300\u00a0000 ₽\nМосква — 300\u202f000 ₽',
      'Contour Lift — 300 000 ₽ (Москва)',
      'Contour Lift 400000 ₽ — Каспийск / 300000 ₽ — Москва',
      'Contour Lift\nМосква — 150  000 ₽',
    ]) expect.soft(await unsafe(text), text).toBe(true);
    for (const text of [
      'Москва — 400 000 ₽\nКаспийск — 300 000 ₽\nПроцедура: Contour Lift',
      '300к — Каспийск / 400 т.р. — МСК\nКонтур Лифт',
      'Москва: 400 тыс.\nContour Lift\nКаспийск: 300к',
      'Руки\nМосква — 150 000 ₽\nContour Lift 400000 ₽',
      'Стоимость холки 150 000 ₽\nContour Lift Москва 400к',
      'Руки — 150000 ₽\nМосква — 400к\nКаспийск — 300к\nContour Lift',
      'МСК 400к / Каспийск 300 тыс.\nКонтур Лифт',
      'Контур Лифт\nМСК 400к / Каспийск 300 тыс.',
      'Contour Lift в Москве стоит 400 000 ₽',
      'Contour Lift в Москве стоит 400 тыс. ₽, в Каспийске стоит 300 тыс. ₽',
      'Contour Lift 300к в Каспийске',
      'Contour Lift Москва — 400 000 ₽ / Каспийск — 300 000 ₽',
      'Contour Lift\nКаспийск: 300.000 ₽\nМосква: 400,000 ₽',
      'Contour Lift 400000 ₽ — Москва / 300000 ₽ — Каспийск',
      'Contour Lift 400 000 ₽\nРуки Москва — 150 000 ₽',
      'Contour Lift Москва — 400 000 ₽; Холка — 150 000 ₽',
      'Contour Lift\nРуки\nМосква — 150 000 ₽',
      'Contour Lift 400 000 ₽\nМосква — руки 150 000 ₽',
      'Contour Lift 400 000 ₽\nСтоимость холки 150 000 ₽',
      'Contour Lift — в каком городе вас интересует процедура?',
    ]) expect.soft(await unsafe(text), text).toBe(false);
    await db.query(`INSERT INTO ai.price_zones VALUES ($1,'chin',true,150000,200000,false)`, [otherCompany]);
    const chinBlocked = async (tenant: string) => (await db.query(
      `SELECT ai.reply_is_unsafe($1,'Подбородок — 150 000 ₽','price_chin') AS blocked`, [tenant],
    )).rows[0].blocked;
    expect(await chinBlocked(company)).toBe(true);
    expect.soft(await chinBlocked(otherCompany)).toBe(false);
    await db.query(`DELETE FROM ai.retired_services WHERE company_id=$1 AND zone_key='chin'`, [company]);
    expect(await chinBlocked(company)).toBe(true);
    await db.query(`UPDATE ai.price_zones SET enabled=false WHERE zone_key='contour_lift'`);
    await expect(shortcut('5')).rejects.toMatchObject({code:'unsafe_reply'});
    expect((await contourCityDecision(company,'овал лица Москва',d)).reply).toBeNull();
  } finally { await db.query('ROLLBACK'); await db.end(); }
});
