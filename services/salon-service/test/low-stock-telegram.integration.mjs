// Собрать salon-service и применить миграции к отдельной локальной PostgreSQL.
import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { test, after } from 'node:test';
import pg from 'pg';

const url = new URL(process.env.LOW_STOCK_TELEGRAM_TEST_DATABASE_URL || '');
assert.equal(url.hostname, '127.0.0.1');
assert.equal(url.pathname, '/samaya_low_stock_telegram_test');
assert.ok(url.port);
const db = new pg.Pool({ connectionString: url.href });
const company = randomUUID(), employee = randomUUID(), product = randomUUID(), groupChat = -123456;
const bot = 'local-test-bot-stub';
const hash = value => createHash('sha256').update(value).digest();
const botHash = hash(bot);
process.env.DATABASE_URL = url.href;
process.env.DEFAULT_COMPANY_ID = company;
process.env.JWT_SECRET = randomBytes(32).toString('hex');
process.env.WHATSAPP_SERVICE_URL = 'http://mock-whatsapp.invalid';
process.env.INSTAGRAM_SERVICE_URL = 'http://mock-instagram.invalid';
const require = createRequire(import.meta.url);
const { pollTelegramUpdatesOnce } = require('../dist/ai/telegram-replies.js');
const { deliverLowStockBatch } = require('../dist/ai/low-stock-delivery.js');
// Вторая копия модуля имитирует другую реплику: независимые пул и guard процесса.
delete require.cache[require.resolve('../dist/ai/low-stock-delivery.js')];
const { deliverLowStockBatch: deliverReplica } = require('../dist/ai/low-stock-delivery.js');
const { pool: salonPool } = require('../dist/db.js');

await db.query(`INSERT INTO users.companies(id,slug,name) VALUES($1::uuid,$1::uuid::text,'Проверка Telegram')`, [company]);
after(async () => {
  try {
    await db.query(`DELETE FROM ai.telegram_outbox WHERE company_id=$1`, [company]);
    await db.query(`DELETE FROM ai.telegram_cursor WHERE company_id=$1`, [company]);
    await db.query(`DELETE FROM ai.telegram_seen WHERE company_id=$1`, [company]);
    await db.query(`DELETE FROM ai.telegram_targets WHERE company_id=$1`, [company]);
    await db.query(`DELETE FROM users.companies WHERE id=$1`, [company]);
  } finally {
    await Promise.all([db.end(), salonPool.end()]);
  }
});
await db.query(`INSERT INTO users.users(id,company_id,email,password_hash,full_name,role,is_active)
  VALUES($1::uuid,$2,$1::uuid::text || '@example.test','test','Сотрудник','master',true)`, [employee, company]);
await db.query(`INSERT INTO salons.integration_credentials(company_id,provider,token) VALUES($1,'telegram',$2)`, [company, bot]);
await db.query(`INSERT INTO inventory.low_stock_config(company_id,user_id) VALUES($1,$2)`, [company, employee]);
await db.query(`INSERT INTO inventory.products(id,company_id,name,min_stock,tracking_mode) VALUES($1,$2,'Гель',5,'auto')`, [product, company]);
await db.query(`INSERT INTO ai.telegram_outbox(company_id,chat_id,message_id,channel,thread_key) VALUES($1,$2,42,'whatsapp','777')`, [company, groupChat]);
await db.query(`INSERT INTO ai.telegram_outbox(company_id,chat_id,message_id,channel,thread_key) VALUES($1,$2,43,'instagram','ig-thread')`, [company, groupChat]);
await db.query(`INSERT INTO ai.telegram_targets(company_id,chat_id,channel) VALUES($1,$2,'instagram')`, [company, groupChat]);

let updateId = 0;
const update = (text, id = groupChat, type = 'group', extra = {}) => ({ update_id: ++updateId, message: {
  chat: { id, type, title: 'Тестовая группа' }, from: { id: Math.abs(id), is_bot: false }, message_id: updateId, text, ...extra,
} });

async function mockTelegram(run, { updates = [], replies = [], sends = [], send } = {}) {
  const actualFetch = globalThis.fetch;
  globalThis.fetch = async (target, options) => {
    const request = new URL(target);
    if (request.origin === process.env.WHATSAPP_SERVICE_URL && request.pathname === '/api/whatsapp/send') {
      replies.push(JSON.parse(options.body));
      return Response.json({ ok: true });
    }
    if (request.origin === process.env.INSTAGRAM_SERVICE_URL) {
      assert.ok(options.headers['X-Instagram-Manual-Proof']);
      if (request.pathname === '/api/instagram/send') replies.push(JSON.parse(options.body));
      else if (request.pathname === '/api/instagram/send-media') replies.push({ media: options.body.toString() });
      else assert.fail(request.pathname);
      return Response.json({ ok: true });
    }
    assert.equal(request.origin, 'https://api.telegram.org');
    assert.ok(options.dispatcher);
    if (request.pathname.endsWith('/getUpdates')) return Response.json({ ok: true, result: updates });
    if (request.pathname.endsWith('/setMessageReaction')) return Response.json({ ok: true });
    if (request.pathname.endsWith('/getFile')) return Response.json({ ok: true, result: { file_path: 'fixture.jpg' } });
    if (request.pathname.endsWith('/fixture.jpg')) return new Response('fixture-photo');
    if (request.pathname.endsWith('/sendMessage')) {
      const payload = JSON.parse(options.body);
      sends.push(payload);
      if (send) await send(payload);
      return Response.json({ ok: true, result: { message_id: 1 } });
    }
    throw new Error('В тесте разрешён только подставной транспорт');
  };
  try { return await run(); } finally { globalThis.fetch = actualFetch; }
}

const poll = (updates, replies) => mockTelegram(() => pollTelegramUpdatesOnce(), { updates, replies });
const cfg = async () => (await db.query(`SELECT telegram_chat_id, link_hash FROM inventory.low_stock_config WHERE company_id=$1`, [company])).rows[0];
const seen = async () => (await db.query(`SELECT last_text FROM ai.telegram_seen WHERE company_id=$1 AND chat_id=$2`, [company, groupChat])).rows[0];
const alertState = async id => (await db.query(`SELECT telegram_attempted_at,telegram_sent_at FROM inventory.low_stock_alerts WHERE id=$1`, [id])).rows[0];
const enqueue = async (productId = product) => (await db.query(`INSERT INTO inventory.low_stock_alerts
  (company_id,product_id,user_id,assignment_id,product_name,unit,stock_qty,min_stock)
  SELECT company_id,$2,user_id,assignment_id,'Гель','шт',0,5 FROM inventory.low_stock_config WHERE company_id=$1
  RETURNING id`, [company, productId])).rows[0].id;
const issue = async (chatId = 123456) => {
  const code = randomBytes(16).toString('hex');
  await db.query(`UPDATE inventory.low_stock_config SET link_hash=$2, link_bot_hash=$3, link_expires_at=now()+interval '10 minutes', link_chat_id=$4
    WHERE company_id=$1`, [company, hash(code), botHash, chatId]);
  return `/warehouse_link ${code}`;
};

test('обычные групповые сообщения и клиентские реплаи с похожим текстом не теряются', async () => {
  const text = '/warehouse_link это обычный текст ответа';
  const caption = '/warehouse_link это подпись фото';
  const replies = [];
  await poll([update(text, groupChat, 'group', { reply_to_message: { message_id: 42 } })], replies);
  assert.deepEqual(replies, [{ phone: '777', message: text }]);
  assert.deepEqual(await seen(), { last_text: text });
  await poll([update(null, groupChat, 'group', { caption })], replies);
  assert.deepEqual(await seen(), { last_text: caption });
});

test('запрос своего Telegram ID отвечает только в исходный личный чат и не создаёт привязку', async () => {
  const sends=[];
  const replies=[];
  await mockTelegram(() => pollTelegramUpdatesOnce(), { sends, replies, updates: [
    update('/warehouse_id', groupChat, 'group', { reply_to_message: { message_id: 42 } }),
    update('/warehouse_id', 123456, 'private', { forward_origin: { type: 'user' } }),
    update('/warehouse_id', 123456, 'private'),
  ] });
  assert.equal(sends.length,1);
  assert.equal(sends[0].chat_id,'123456');
  assert.match(sends[0].text,/123456/);
  assert.deepEqual(replies,[{phone:'777',message:'/warehouse_id'}]);
  assert.equal((await cfg()).telegram_chat_id,null);
});

test('точная команда, раскрытая в группе, отзывается без передачи в CRM-реплай или журнал', async () => {
  await db.query(`DELETE FROM ai.telegram_seen WHERE company_id=$1`, [company]);
  const command = await issue();
  const replies = [];
  await poll([update(command, groupChat, 'group', { reply_to_message: { message_id: 42 } })], replies);
  assert.deepEqual(replies, []);
  assert.ok(await seen(), 'Группа должна попасть в обнаружение');
  assert.ok(!(await seen()).last_text?.includes(command));
  assert.deepEqual(await cfg(), { telegram_chat_id: null, link_hash: null });
  await poll([update(command, 123456, 'private')], replies);
  assert.equal((await cfg()).telegram_chat_id, null);
});

test('точный код в подписи скрывается, не теряя исходное вложение', async () => {
  const command = await issue();
  const caption = '/warehouse_link это подпись фото';
  const replies = [];
  const attachment = captionText => update(undefined, groupChat, 'group', { caption: captionText,
    reply_to_message: { message_id: 43 }, photo: [{ file_id: 'photo-fixture' }] });
  await poll([attachment(caption), attachment(command)], replies);
  assert.deepEqual(replies, [{ media: 'fixture-photo' }, { thread_id: 'ig-thread', message: caption }, { media: 'fixture-photo' }]);
  assert.deepEqual(await seen(), { last_text: caption });
  assert.deepEqual(await cfg(), { telegram_chat_id: null, link_hash: null });
});

test('личный чат выбирает CRM; реплай, пересылка и другой чат не проходят', async () => {
  for (const [id, extra] of [[654321, {}], [123456, { reply_to_message: { message_id: 42 } }],
    [123456, { forward_origin: { type: 'user' } }], [123456, { external_reply: {} }]]) {
    await poll([update(await issue(), id, 'private', extra)]);
    assert.deepEqual(await cfg(), { telegram_chat_id: null, link_hash: null });
  }
  const command = await issue();
  await poll([update(command + '\n', 123456, 'private')]);
  assert.equal((await cfg()).telegram_chat_id, null);
  assert.ok((await cfg()).link_hash);
  await poll([update(command, 123456, 'private')]);
  assert.deepEqual(await cfg(), { telegram_chat_id: '123456', link_hash: null });
});

test('блокировка получателя до запроса не помечает попытку и доставка возобновляется', async () => {
  await db.query(`UPDATE inventory.low_stock_config SET telegram_chat_id=123456, telegram_bot_hash=$2 WHERE company_id=$1`, [company, botHash]);
  const id = await enqueue();
  const blocker = await db.connect();
  const sends = [];
  try {
    await blocker.query('BEGIN');
    await blocker.query(`SELECT 1 FROM inventory.low_stock_config WHERE company_id=$1 FOR UPDATE`, [company]);
    await mockTelegram(() => deliverLowStockBatch(company), { sends });
    assert.deepEqual(sends, []);
    assert.deepEqual(await alertState(id), { telegram_attempted_at: null, telegram_sent_at: null });
  } finally {
    await blocker.query('ROLLBACK');
    blocker.release();
  }
  await mockTelegram(() => Promise.all([deliverLowStockBatch(company), deliverReplica(company)]), {
    sends, send: async () => {
      const row = await alertState(id);
      assert.ok(row.telegram_attempted_at, 'До HTTP другая сессия видит durable попытку');
      assert.equal(row.telegram_sent_at, null);
    },
  });
  assert.equal(sends.length, 1);
  assert.equal(sends[0].chat_id, '123456');
  assert.ok((await alertState(id)).telegram_sent_at);
});

test('заблокированная строка не мешает следующей, а потеря ответа после HTTP не повторяется', async () => {
  await db.query(`UPDATE inventory.low_stock_config SET telegram_chat_id=123456, telegram_bot_hash=$2 WHERE company_id=$1`, [company, botHash]);
  await db.query(`UPDATE inventory.low_stock_alerts SET resolved_at=now() WHERE company_id=$1`, [company]);
  const otherProduct = randomUUID();
  await db.query(`INSERT INTO inventory.products(id,company_id,name,min_stock,tracking_mode) VALUES($1,$2,'Перчатки',5,'auto')`, [otherProduct, company]);
  const locked = await enqueue();
  const ready = await enqueue(otherProduct);
  await db.query(`UPDATE inventory.low_stock_alerts SET created_at=created_at-interval '1 minute' WHERE id=$1`, [locked]);
  const blocker = await db.connect();
  const sends = [];
  try {
    await blocker.query('BEGIN');
    await blocker.query(`SELECT 1 FROM inventory.low_stock_alerts WHERE id=$1 FOR UPDATE`, [locked]);
    await mockTelegram(() => deliverLowStockBatch(company), { sends, send: async () => { throw new Error('Потерян ответ'); } });
    assert.equal(sends.length, 1);
    assert.equal(sends[0].chat_id, '123456');
    assert.deepEqual(await alertState(locked), { telegram_attempted_at: null, telegram_sent_at: null });
    const failed = await alertState(ready);
    assert.ok(failed.telegram_attempted_at);
    assert.equal(failed.telegram_sent_at, null);
  } finally {
    await blocker.query('ROLLBACK');
    blocker.release();
  }
  await mockTelegram(() => deliverReplica(company), { sends });
  assert.equal(sends.length, 2);
  assert.ok((await alertState(locked)).telegram_sent_at);
  assert.equal((await alertState(ready)).telegram_sent_at, null);
});
