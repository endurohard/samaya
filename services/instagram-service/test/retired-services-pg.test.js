import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import pg from 'pg';

const url = process.env.RETIRE_TEST_DATABASE_URL;
const company = '00000000-0000-0000-0000-000000000001';
const body = 'CONTOUR LIFT (лазерная липосакция средней, нижней трети и шеи, а также Morpheus 8 и FaceTite) 300.000₽\n\n🔴 ЛЛ овал лица, средней, нижней трети и шеи (устраняет жировые ловушки)\n🔴 FaceTite (подтягивает кожу и мышцы платизмы)\n🔴 Микроигольчатый RF-лифтинг Morpheus 8 (уплотняет и сокращает кожный лоскут)';

test('094: замена цены, код, повторная попытка и очередь', { skip: !url }, async t => {
  const target = new URL(url);
  assert.equal(target.hostname, '127.0.0.1');
  assert.equal(target.pathname, '/samaya_retire_test');
  assert.equal(target.search, '');
  assert.equal(target.port, '55629');
  assert.equal(target.username, 'atomic_fixture');
  const db = new pg.Client({ connectionString: url });
  await db.connect();
  t.after(async () => { await db.query('ROLLBACK'); await db.end(); });
  await db.query(`BEGIN;
    CREATE SCHEMA ai;
    CREATE TABLE ai.retired_services(company_id uuid, zone_key text, title text, aliases text[], replacement_key text);
    CREATE TABLE ai.reply_templates(company_id uuid, topic text, body text);
    CREATE TABLE ai.price_zones(company_id uuid, zone_key text, enabled boolean, price_kaspiysk integer, price_moscow integer, by_weight boolean, title text NOT NULL);
    INSERT INTO ai.retired_services VALUES ('${company}','chin','второй подбородок',ARRAY['подбородок','подбородка','овал лица','овала лица'],'contour_lift'),
      ('${company}','old','Старая услуга',ARRAY['прежнее имя'],NULL);
    INSERT INTO ai.price_zones VALUES ('${company}','contour_lift',true,315000,420000,false,'Contour Lift');`);
  await db.query('INSERT INTO ai.reply_templates VALUES ($1,$2,$3)', [company,'contour_lift',body]);
  const sql = await readFile(new URL('../../../database/migrations/094_ai_retired_replies.sql', import.meta.url), 'utf8');
  await db.query(sql);
  await db.query(sql);
  const updated = (await db.query('SELECT body FROM ai.reply_templates')).rows[0].body;
  assert.equal(updated,body.replace('300.000₽','{цена:contour_lift}'));
  const unsafe = async (text, topic = null) => (await db.query('SELECT ai.reply_is_unsafe($1,$2,$3) AS blocked',[company,text,topic])).rows[0].blocked;
  for (const text of ['ВТОРОЙ ПОДБОРОДОК 150.000₽','ЛЛ овала лица 200 000','Подбородка','{цена:arms}',
    'Прежнее имя','Старая услуга',body, 'Contour Lift 420 000 ₽ и овал лица 150000', 'ЛЛ овал лица']) assert.equal(await unsafe(text),true,text);
  assert.equal(await unsafe('150 000 ₽','price_chin'),true);
  assert.equal(await unsafe('Contour Lift Morpheus 8 420 000 ₽'),false);
  assert.equal(await unsafe('Contour Lift 420 000 ₽\nХолка 200 000 ₽'),false);
  assert.equal(await unsafe('Contour Lift 150000'),true);
  assert.equal(await unsafe('Овал 150 тыс.'),true);
  for (const text of ['Холка 200 000 ₽', 'Руки 150.000₽', updated.replace('{цена:contour_lift}','420 000 ₽')]) assert.equal(await unsafe(text),false,text);

  process.env.DEFAULT_COMPANY_ID = company;
  await db.query(`CREATE SCHEMA instagram;
    CREATE TABLE instagram.threads(company_id uuid,thread_id text,ai_draft text,ai_draft_at timestamptz,ai_safe boolean,updated_at timestamptz);
    INSERT INTO instagram.threads(company_id,thread_id,ai_draft) VALUES ('${company}','123','Подбородок 150000')`);
  const { pool, getDraft, saveDraft } = await import('../src/store.js');
  const { sendMessage, graphCall } = await import('../src/graph.js');
  const { sendParts } = await import('../src/parts.js');
  const { createManualContext } = await import('../src/auto-reply-policy.js');
  const context = createManualContext({ companyId: company, actorId: 'staff', target: { kind: 'dm', id: '123' } });
  const sent = t.mock.method(globalThis, 'fetch', async () => ({ ok:true, json:async () => ({message_id:'fixture'}) }));
  t.mock.method(pool,'query', async (sql, params) => {
    if (sql.includes('integration_credentials')) return { rows:[{token:'fixture',meta:{host:'graph.instagram.com'}}] };
    if (sql.includes('channel_settings')) return { rows:[{test_mode:false,test_users:[]}] };
    if (sql.includes('instagram.comments')) return { rows:[{company_id:company,comment_id:'123'}] };
    return db.query(sql, params);
  });
  const text = 'Овал лица 150.000₽';
  assert.equal((await sendMessage('123',text,{context})).blocked,true);
  assert.equal((await sendMessage('123','{цена:arms}')).blocked,true);
  assert.equal((await graphCall('POST','me/messages',{body:{recipient:{id:'123'},message:{text}},context})).blocked,true);
  assert.equal((await graphCall('POST','123/replies',{query:{message:text}})).blocked,true);
  assert.equal((await sendParts('123',[{type:'text',text:'Здравствуйте'},{type:'text',text}],null,{context})).sent,0);
  assert.equal(sent.mock.callCount(),0);
  assert.equal((await sendMessage('123','Холка 200 000 ₽',{context})).ok,true);
  assert.equal(sent.mock.callCount(),1);
  assert.equal(await getDraft('123'),null);
  assert.equal(await saveDraft('123',text,true),0);
  assert.equal(await saveDraft('123','Руки 200 000 ₽',false),1);
  assert.equal((await getDraft('123')).ai_draft,'Руки 200 000 ₽');
});
