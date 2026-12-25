// Собрать inventory-service и salon-service и применить миграции к отдельной локальной БД.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import pg from 'pg';
import { SignJWT } from 'jose';

const url = new URL(process.env.LOW_STOCK_TEST_DATABASE_URL || '');
assert.equal(url.hostname, '127.0.0.1');
assert.equal(url.pathname, '/samaya_low_stock_test');
assert.ok(url.port);
const db = new pg.Pool({ connectionString: url.href });
const secret = randomBytes(32).toString('hex');
const portProbe = createServer().listen(0, '127.0.0.1');
await once(portProbe, 'listening');
const { port } = portProbe.address();
await new Promise((resolve, reject) => portProbe.close(error => error ? reject(error) : resolve()));
const company = randomUUID(), other = randomUUID();
const owner = randomUUID(), employee = randomUUID(), admin = randomUUID();
const patient = randomUUID(), inactive = randomUUID(), stranger = randomUUID();
const bot = 'local-test-bot-stub';
const base = `http://127.0.0.1:${port}/api/inventory`;
let child;

async function call(method, path, user, role, permissions, body, tenant = company) {
  const headers = { 'content-type': 'application/json' };
  if (user) {
    headers.authorization = 'Bearer ' + await new SignJWT({ company_id: tenant, role, permissions, type: 'access' })
      .setSubject(user).setProtectedHeader({ alg: 'HS256' }).setExpirationTime('1h').sign(Buffer.from(secret));
  }
  const res = await fetch(`${base}/${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, data: res.headers.get('content-type')?.includes('json') ? await res.json() : null };
}
const cfg = (user = owner, role = 'owner', perms) => call('GET', 'low-stock/config', user, role, perms);
const assign = async user_id => call('PUT', 'low-stock/config', owner, 'owner', undefined,
  { user_id, expected_assignment_id: (await cfg()).data.assignment_id });
const mine = (user = employee, role = 'master', tenant = company) => call('GET', 'low-stock/mine', user, role, undefined, undefined, tenant);
const link = (user = employee, telegram_user_id = '123456') => call('POST', 'low-stock/link', user, 'master', undefined, { telegram_user_id });
const empty = { items: [], assigned: false, telegram_connected: false };
const require = createRequire(import.meta.url);
const telegramPath = '../../../services/salon-service/dist';
const mockTelegram = async (updates, run, sends = [], status = 200) => {
  const actualFetch = globalThis.fetch;
  globalThis.fetch = async (target, options) => {
    const request = new URL(target);
    assert.equal(request.origin, 'https://api.telegram.org');
    assert.ok(options.dispatcher, 'Используется действующий Telegram dispatcher');
    if (request.pathname.endsWith('/getUpdates')) return Response.json({ ok: true, result: updates });
    if (request.pathname.endsWith('/sendMessage')) {
      sends.push(JSON.parse(options.body));
      return Response.json({ ok: status === 200, result: { message_id: 1 } }, { status });
    }
    throw new Error('В тесте разрешён только подставной транспорт Telegram');
  };
  try { return await run(); } finally { globalThis.fetch = actualFetch; }
};
let salonPool;
let inventoryPool;

try {
  await db.query(`INSERT INTO users.companies(id,slug,name) VALUES($1::uuid,$1::uuid::text,'Проверка'),($2::uuid,$2::uuid::text,'Другая')`, [company, other]);
  for (const [id, tenant, name, role, active] of [
    [owner, company, 'Владелец', 'owner', true], [admin, company, 'Администратор', 'admin', true],
    [employee, company, 'Сотрудник', 'master', true], [patient, company, 'Пациент', 'client', true],
    [inactive, company, 'Неактивный', 'master', false], [stranger, other, 'Чужой', 'master', true],
  ]) {
    await db.query(`INSERT INTO users.users(id,company_id,email,password_hash,full_name,role,is_active)
      VALUES($1::uuid,$2,$1::uuid::text || '@example.test','test', $3,$4,$5)`, [id, tenant, name, role, active]);
  }
  await db.query(`INSERT INTO salons.integration_credentials(company_id,provider,token) VALUES($1,'telegram',$2)`, [company, bot]);
  const env = { ...process.env, NODE_ENV: 'test', DATABASE_URL: url.href, JWT_SECRET: secret, DEFAULT_COMPANY_ID: company,
    PORT: port, CONSUME_WORKER_ENABLED: 'false', LOG_LEVEL: 'silent' };
  child = spawn(process.execPath, [new URL('../dist/index.js', import.meta.url).pathname], { env, stdio: ['ignore', 'ignore', 'inherit'] });
  let listening = false;
  for (let i = 0; i < 80; i++) {
    assert.equal(child.exitCode, null, 'inventory-service запустился');
    try { if ((await fetch(`http://127.0.0.1:${port}/health`)).ok) { listening = true; break; } } catch { /* Ждём запуска HTTP. */ }
    await sleep(50);
  }
  assert.ok(listening, 'inventory-service отвечает на /health');
  const start = await cfg();
  assert.equal(start.status, 200, 'GET /low-stock/config должен быть доступен владельцу');
  assert.equal(start.data.user_id, null);
  assert.equal(start.data.telegram_connected, false);
  assert.deepEqual(new Set(start.data.employee_options.map(x => x.id)), new Set([owner, admin, employee]));
  assert.equal(start.data.employee_options.find(x => x.id === employee).name, 'Сотрудник');
  assert.equal((await cfg(null)).status, 401);
  assert.equal((await cfg(admin, 'admin')).status, 403);
  assert.equal((await cfg(admin, 'admin', { 'inventory.view': true })).status, 200);
  assert.equal((await cfg(employee, 'master', { 'inventory.view': true })).status, 403);
  assert.equal((await call('PUT', 'low-stock/config', admin, 'admin', { 'inventory.view': true }, { user_id: employee })).status, 403);
  assert.deepEqual(await mine(), { status: 200, data: empty });
  assert.equal((await link()).status, 403);
  for (const user of [patient, inactive, stranger]) assert.equal((await assign(user)).status, 400);
  const assigned = await call('PUT', 'low-stock/config', admin, 'admin', { 'inventory.manage': true },
    { user_id: employee, expected_assignment_id: start.data.assignment_id });
  assert.equal(assigned.status, 200);
  assert.equal(assigned.data.user_id, employee);
  assert.deepEqual((await cfg()).data, assigned.data);
  assert.deepEqual((await mine()).data, { ...empty, assigned: true });
  assert.deepEqual((await mine(patient, 'client')).data, empty);
  assert.deepEqual((await mine(employee, 'master', other)).data, empty);
  assert.equal((await call('GET', 'products', employee, 'master')).status, 403);
  console.log('PASS HTTP: конфигурация, роли/права, списки сотрудников и изоляция inbox');
  for (const invalid of ['', '0', '-123456', '0123456', '9007199254740992', 123456]) {
    assert.equal((await link(employee, invalid)).status, 400, 'Не принимать неверный Telegram ID');
  }
  const intent = await link();
  assert.equal(intent.status, 200);
  assert.deepEqual(Object.keys(intent.data), ['command']);
  assert.match(intent.data.command, /^\/warehouse_link [0-9a-f]{32}$/);
  assert.notEqual((await link()).data.command, intent.data.command);
  assert.equal((await mine()).data.telegram_connected, false, 'Выданный код не равен привязке');
  assert.equal((await db.query('SELECT link_chat_id FROM inventory.low_stock_config WHERE company_id=$1',[company])).rows[0].link_chat_id, '123456');
  assert.equal((await assign(null)).data.user_id, null);
  assert.equal((await db.query('SELECT link_chat_id FROM inventory.low_stock_config WHERE company_id=$1',[company])).rows[0].link_chat_id, null);
  assert.deepEqual((await mine()).data, empty);
  assert.equal((await link()).status, 403);
  console.log('PASS HTTP: выдача одноразовой команды и снятие назначения');

  process.env.DATABASE_URL = url.href;
  process.env.DEFAULT_COMPANY_ID = company;
  process.env.JWT_SECRET = secret;
  ({ pool: salonPool } = require(`${telegramPath}/db.js`));
  const { pollTelegramUpdatesOnce } = require(`${telegramPath}/ai/telegram-replies.js`);
  assert.equal((await assign(employee)).status, 200);
  const newIntent = (await link()).data.command;
  let updateId = 0;
  const update = (text, id = 123456, type = 'private', extra = {}) => ({ update_id: ++updateId, message: {
    chat: { id, type }, from: { id: Math.abs(id), is_bot: false }, message_id: updateId, text, ...extra,
  } });
  const polling = (...input) => mockTelegram(input, () => pollTelegramUpdatesOnce());
  const expired = newIntent;
  await db.query(`UPDATE inventory.low_stock_config SET link_expires_at = now() - interval '1 minute' WHERE company_id=$1`, [company]);
  await polling(update(expired));
  assert.equal((await mine()).data.telegram_connected, false, 'Просроченный код отклонён');
  const exposed = (await link()).data.command;
  await polling(update(exposed, -123456, 'group'), update(exposed), update(expired));
  assert.equal((await mine()).data.telegram_connected, false, 'Код, показанный в группе, уже погашен');
  await polling(update((await link()).data.command, 123456, 'private', { forward_origin: { type: 'user' } }));
  await polling(update((await link()).data.command, 123456, 'private', { from: { id: 21, is_bot: false } }));
  await polling(update((await link()).data.command, 654321));
  assert.equal((await mine()).data.telegram_connected, false, 'Пересылка, группа и чужой отправитель не привязывают чат');
  const valid = (await link()).data.command;
  await mockTelegram([update(valid), update(valid, 654321)], () => Promise.all([pollTelegramUpdatesOnce(), pollTelegramUpdatesOnce()]));
  assert.equal((await mine()).data.telegram_connected, true);
  assert.equal((await cfg()).data.telegram_connected, true);
  const persisted = (await db.query(`SELECT telegram_chat_id, link_hash, link_chat_id FROM inventory.low_stock_config WHERE company_id=$1`, [company])).rows[0];
  assert.deepEqual(persisted, { telegram_chat_id: '123456', link_hash: null, link_chat_id: null });
  assert.equal((await db.query(`SELECT count(*)::int AS n FROM ai.telegram_seen WHERE company_id=$1 AND chat_id < '0' AND last_text LIKE '/warehouse_link%'`, [company])).rows[0].n, 0);
  console.log('PASS Telegram getUpdates (мок транспорта): только исходное личное сообщение, срок, повтор, атомарное потребление и отсутствие кода в журнале');

  const warehouse = randomUUID(), active = randomUUID(), foreign = randomUUID();
  await db.query(`INSERT INTO inventory.warehouses(id,company_id,name) VALUES($1,$2,'Тест')`, [warehouse, company]);
  for (const [id, tenant, name, min, enabled, mode] of [
    [active, company, 'Гель', 5, true, 'auto'], [foreign, other, 'Чужой запас', 5, true, 'auto'],
    [randomUUID(), company, 'Без порога', 0, true, 'auto'], [randomUUID(), company, 'Неактивный', 8, false, 'manual'],
    [randomUUID(), company, 'Только расходы', 8, true, 'expense_only'],
  ]) await db.query(`INSERT INTO inventory.products(id,company_id,name,min_stock,is_active,tracking_mode)
    VALUES($1,$2,$3,$4,$5,$6)`, [id, tenant, name, min, enabled, mode]);
  const lot = randomUUID();
  await db.query(`INSERT INTO inventory.stock_lots(id,company_id,product_id,warehouse_id,qty_received,qty_remaining)
    VALUES ($1,$2,$3,$4,20,1), (uuid_generate_v4(),$2,$3,$4,9,2), (uuid_generate_v4(),$5,$3,$4,99,99)`,
  [lot, company, active, warehouse, other]);
  await db.query(`INSERT INTO ai.telegram_targets(company_id,channel,chat_id,thread_id) VALUES($1,'instagram','-1001234567890',3)`, [company]);
  ({ pool: inventoryPool } = require('../dist/db.js'));
  const { scanLowStockBatch } = require('../dist/low-stock-worker.js');
  const { deliverLowStockBatch } = require(`${telegramPath}/ai/low-stock-delivery.js`);
  const sends = [];
  const send = () => mockTelegram([], () => deliverLowStockBatch(company), sends);

  assert.equal((await assign(null)).status, 200);
  await scanLowStockBatch(null);
  await send();
  assert.equal(sends.length, 0);
  assert.equal((await db.query(`SELECT count(*)::int AS n FROM inventory.low_stock_alerts WHERE company_id IN ($1,$2)`, [company, other])).rows[0].n, 0);
  await assign(employee);
  await Promise.all([scanLowStockBatch(null), scanLowStockBatch(null)]);
  const first = (await mine()).data.items;
  assert.equal(first.length, 1, 'Нужен один снимок независимо от транспорта, режима и чужих данных');
  assert.deepEqual(first.map(({ id, created_at, ...snapshot }) => snapshot), [{ product_name: 'Гель', unit: 'шт', stock_qty: 3, min_stock: 5 }]);
  assert.ok(first[0].id && Number.isFinite(Date.parse(first[0].created_at)));
  assert.deepEqual((await mine(admin, 'admin')).data, empty);
  await send();
  assert.equal(sends.length, 0, 'Нет доставки до подтверждённой привязки');
  await polling(update((await link()).data.command));
  await mockTelegram([], () => Promise.all([deliverLowStockBatch(company), deliverLowStockBatch(company)]), sends);
  assert.equal(sends.length, 1);
  assert.deepEqual(Object.keys(sends[0]).sort(), ['chat_id', 'text']);
  assert.equal(sends[0].chat_id, '123456');
  assert.match(sends[0].text, /Гель/);
  await scanLowStockBatch(null);
  await send();
  assert.equal(sends.length, 1, 'Низкий остаток не напоминает повторно');
  assert.deepEqual((await mine()).data.items, first);

  await db.query(`UPDATE inventory.stock_lots SET qty_remaining=3 WHERE id=$1`, [lot]);
  await scanLowStockBatch(null);
  assert.ok((await db.query(`SELECT resolved_at FROM inventory.low_stock_alerts WHERE id=$1`, [first[0].id])).rows[0].resolved_at);
  assert.deepEqual((await mine()).data.items, [], 'Пополнение гасит предупреждение в личном кабинете');
  await db.query(`UPDATE inventory.stock_lots SET qty_remaining=2 WHERE id=$1`, [lot]);
  await scanLowStockBatch(null);
  await send();
  assert.equal(sends.length, 2);
  assert.equal((await mine()).data.items.length, 1);
  assert.notEqual((await mine()).data.items[0].id, first[0].id);
  console.log('PASS склад: остаток по партиям, строгий порог, фильтрация, нет дублей, повтор после пополнения и только личный чат');

  const replenish = async () => { await db.query(`UPDATE inventory.stock_lots SET qty_remaining=9 WHERE id=$1`, [lot]); await scanLowStockBatch(null); };
  const spend = async () => { await db.query(`UPDATE inventory.stock_lots SET qty_remaining=0 WHERE id=$1`, [lot]); await scanLowStockBatch(null); };
  await replenish();
  await spend();
  await mockTelegram([], () => deliverLowStockBatch(company), sends, 503);
  await send();
  assert.equal(sends.length, 3, 'Не повторяем попытку после ошибки транспорта');
  const allFirstEmployee = (await mine()).data.items;
  assert.equal(allFirstEmployee.length, 1);
  const { rows: [failure] } = await db.query(`SELECT telegram_attempted_at, telegram_sent_at FROM inventory.low_stock_alerts WHERE id=$1`, [allFirstEmployee[0].id]);
  assert.ok(failure.telegram_attempted_at);
  assert.equal(failure.telegram_sent_at, null);

  const beforeRotation = (await link()).data.command;
  await db.query(`UPDATE salons.integration_credentials SET token=$2 WHERE company_id=$1 AND provider='telegram'`, [company, bot + '-rotated']);
  await polling(update(beforeRotation, 654321));
  assert.equal((await mine()).data.telegram_connected, false, 'Старые привязка и код не действуют с другим токеном');
  await replenish();
  await spend();
  await send();
  assert.equal(sends.length, 3);
  const noLeak = (await mine()).data.items[0].id;
  assert.equal((await assign(admin)).data.telegram_connected, false);
  assert.deepEqual((await mine()).data, empty);
  const newLink = await call('POST', 'low-stock/link', admin, 'admin', undefined, { telegram_user_id: '654321' });
  assert.equal(newLink.status, 200);
  await polling(update(newLink.data.command, 654321));
  await send();
  assert.equal(sends.length, 3, 'Нельзя переслать уведомление, созданное для прошлого назначения');
  assert.deepEqual((await mine(admin, 'admin')).data.items, []);
  assert.equal((await db.query(`SELECT telegram_attempted_at FROM inventory.low_stock_alerts WHERE id=$1`, [noLeak])).rows[0].telegram_attempted_at, null);
  await scanLowStockBatch(null);
  const reassigned = (await mine(admin, 'admin')).data.items;
  assert.equal(reassigned.length, 1, 'Новый ответственный видит текущую нехватку без искусственного пополнения');
  assert.notEqual(reassigned[0].id, noLeak);
  await send();
  assert.equal(sends.length, 4);
  assert.equal(sends.at(-1).chat_id, '654321');

  await replenish();
  await spend();
  await db.query(`UPDATE users.users SET is_active=false WHERE id=$1`, [admin]);
  await send();
  assert.equal(sends.length, 4, 'Неактивный сотрудник не получает уведомление');
  assert.deepEqual((await mine(admin, 'admin')).data, empty);
  assert.equal((await call('POST', 'low-stock/link', admin, 'admin', undefined, { telegram_user_id: '654321' })).status, 403);
  console.log('PASS доставка: сбой не теряет CRM и не дублирует DM; ротация токена, переназначение и деактивация закрывают отправку');
} finally {
  if (child && child.exitCode === null) { child.kill(); await once(child, 'exit'); }
  if (salonPool) await salonPool.end();
  if (inventoryPool) await inventoryPool.end();
  await db.query(`DELETE FROM ai.telegram_seen WHERE company_id=$1`, [company]);
  await db.query(`DELETE FROM ai.telegram_cursor WHERE company_id=$1`, [company]);
  await db.query(`DELETE FROM ai.telegram_targets WHERE company_id=$1`, [company]);
  await db.query(`DELETE FROM inventory.products WHERE company_id IN ($1,$2)`, [company, other]);
  await db.query(`DELETE FROM inventory.warehouses WHERE company_id=$1`, [company]);
  await db.query(`DELETE FROM salons.integration_credentials WHERE company_id=$1`, [company]);
  await db.query(`DELETE FROM users.companies WHERE id IN ($1,$2)`, [company, other]);
  await db.end();
}
