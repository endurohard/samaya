// Локальный PostgreSQL с миграциями; ни Telegram, ни фоновые таймеры не запускаются.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomBytes, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { before, after, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import express from 'express';
import { SignJWT } from 'jose';
import pino from 'pino';

const url = new URL(process.env.LOW_STOCK_TEST_DATABASE_URL || '');
assert.equal(url.protocol, 'postgresql:');
assert.equal(url.hostname, '127.0.0.1');
assert.equal(url.pathname, '/samaya_low_stock_test');
assert.ok(url.port && !url.search && !url.hash);
const secret = randomBytes(32).toString('hex');
process.env.DATABASE_URL = url.href;
process.env.JWT_SECRET = secret;
process.env.CONSUME_WORKER_ENABLED = 'true';
process.env.CONSUME_WORKER_INTERVAL_MS = '60000';
const require = createRequire(import.meta.url);
const { pool: db } = require('../dist/db.js');
const { scanLowStockBatch: scan } = require('../dist/low-stock-worker.js');
const { startConsumeWorker } = require('../dist/worker.js');
const { authenticate, requirePermission, errorHandler } = require('../dist/middleware.js');
const app = express();
app.use(express.json());
app.use('/low-stock', require('../dist/routes/low-stock.js').default);
app.use(authenticate, requirePermission('inventory.manage'));
app.use('/receipts', require('../dist/routes/receipts.js').default);
app.use('/stock', require('../dist/routes/stock.js').default);
app.use(errorHandler);
let server;
const companies = [];
const bookings = [];
before(async () => {
  const { rows: [address] } = await db.query(`SELECT current_database() AS db, host(inet_server_addr()) AS host, inet_server_port() AS port`);
  assert.deepEqual(address, { db: 'samaya_low_stock_test', host: '127.0.0.1', port: Number(url.port) });
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
});
after(async () => {
  if (server) await new Promise(resolve => server.close(resolve));
  try {
    for (const id of bookings) {
      await db.query(`DELETE FROM bookings.booking_events_outbox WHERE booking_id=$1`, [id]);
      await db.query(`DELETE FROM bookings.bookings WHERE id=$1`, [id]);
    }
    for (const id of companies) await db.query(`DELETE FROM users.companies WHERE id=$1`, [id]);
  }
  finally { await db.end(); }
});
async function fixture() {
  const company = randomUUID(), owner = randomUUID(), a = randomUUID(), b = randomUUID(), product = randomUUID();
  await db.query(`INSERT INTO users.companies(id,slug,name) VALUES($1::uuid,$1::uuid::text,'Проверка')`, [company]);
  companies.push(company);
  for (const [id, role] of [[owner, 'owner'], [a, 'master'], [b, 'master']]) {
    await db.query(`INSERT INTO users.users(id,company_id,email,password_hash,full_name,role)
      VALUES($1::uuid,$2,$1::uuid::text || '@example.test','test','Проверка',$3)`, [id, company, role]);
  }
  await db.query(`INSERT INTO inventory.warehouses(company_id,name,is_default) VALUES($1,'Проверка',true)`, [company]);
  await db.query(`INSERT INTO inventory.products(id,company_id,name,min_stock,tracking_mode) VALUES($1,$2,'Гель',5,'auto')`, [product, company]);
  async function call(method, path, body, who = owner, role = 'owner') {
    const token = await new SignJWT({ company_id: company, role, type: 'access' }).setSubject(who)
      .setProtectedHeader({ alg: 'HS256' }).setExpirationTime('1h').sign(Buffer.from(secret));
    const res = await fetch(`http://127.0.0.1:${server.address().port}/${path}`, {
      method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, data: await res.json() };
  }
  return { company, a, b, product, call, config: () => call('GET', 'low-stock/config'),
    put: body => call('PUT', 'low-stock/config', body),
    mine: (who = a, role = 'master') => call('GET', 'low-stock/mine', undefined, who, role),
    receipt: qty => call('POST', 'receipts', { request_key: randomUUID(), items: [{ product_id: product, qty }] }),
    spend: qty => call('POST', 'stock/consumption', { items: [{ product_id: product, qty }] }),
    count: (...qty) => call('POST', 'stock/inventory-check', { items: qty.map(actual_qty => ({ product_id: product, actual_qty })) }),
  };
}

test('Пополнение закрывает эпизод до сканирования, повторное списание создаёт новый эпизод', async () => {
  const f = await fixture();
  await db.query('INSERT INTO inventory.low_stock_config(company_id,user_id) VALUES($1,$2)', [f.company, f.a]);
  assert.equal((await f.receipt(2)).status, 201);
  await scan(null);
  const first = (await f.mine()).data.items[0];
  assert.equal(first.stock_qty, 2);
  assert.equal((await f.mine(f.b)).data.assigned, false);
  assert.equal((await f.mine(f.a, 'admin')).data.assigned, false, 'Старая роль JWT не открывает чужой кабинет');
  assert.equal((await f.count(9, 2)).status, 201);
  assert.equal((await f.mine()).data.items[0].id, first.id, 'Промежуточный избыток одной транзакции не закрывает эпизод');
  const rolledBack = await f.call('POST', 'stock/inventory-check', { items: [
    { product_id: f.product, actual_qty: 9 }, { product_id: randomUUID(), actual_qty: 1 },
  ] });
  assert.equal(rolledBack.status, 500);
  assert.equal((await f.mine()).data.items[0].id, first.id, 'Откат прихода не закрывает эпизод');
  assert.equal((await f.count(9)).status, 201);
  assert.deepEqual((await f.mine()).data.items, [], 'Кабинет видит закрытие сразу после commit инвентаризации');
  assert.equal((await f.spend(6)).status, 201);
  await scan(null);
  const second = (await f.mine()).data.items[0];
  assert.notEqual(second.id, first.id);
  assert.equal(second.stock_qty, 3);
  assert.equal((await f.receipt(2)).status, 201);
  assert.equal((await f.spend(4)).status, 201);
  await scan(null);
  const third = (await f.mine()).data.items[0];
  assert.notEqual(third.id, second.id, 'Между приёмкой и списанием не было прохода сканера');
  assert.equal(third.stock_qty, 1);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM inventory.low_stock_alerts WHERE company_id=$1 AND resolved_at IS NOT NULL', [f.company])).rows[0].n, 2);
});

async function eventually(fn, context) {
  for (let i = 0; i < 100; i++) {
    const outcome = await fn();
    if (outcome) return outcome;
    await sleep(20);
  }
  assert.fail(context);
}
async function waitForLock(blocker, query) {
  return eventually(async () => (await db.query(`SELECT pid FROM pg_stat_activity
    WHERE wait_event_type='Lock' AND $1 = ANY(pg_blocking_pids(pid)) AND query LIKE $2`, [blocker, query])).rows[0], query);
}

test('Сканер пропускает транзакцию приёмки, а автосписание ждёт её commit', async () => {
  const f = await fixture();
  await db.query('INSERT INTO inventory.low_stock_config(company_id,user_id) VALUES($1,$2)', [f.company, f.a]);
  assert.equal((await f.receipt(2)).status, 201);
  await scan(null);
  const first = (await f.mine()).data.items[0];
  const master = randomUUID(), booking = randomUUID(), service = randomUUID(), card = randomUUID();
  await db.query(`INSERT INTO salons.masters(id,company_id,display_name) VALUES($1,$2,'Мастер')`, [master, f.company]);
  await db.query(`INSERT INTO salons.services(id,company_id,name) VALUES($1,$2,'Услуга')`, [service, f.company]);
  await db.query(`INSERT INTO bookings.bookings(id,company_id,master_id,starts_at,ends_at,client_phone)
    VALUES($1,$2,$3,now(),now()+interval '1 hour','+10000000000')`, [booking, f.company, master]);
  bookings.push(booking);
  await db.query(`INSERT INTO bookings.booking_services(booking_id,service_id,service_name,price,duration_minutes) VALUES($1,$2,'Услуга',0,60)`, [booking, service]);
  await db.query(`INSERT INTO inventory.tech_cards(id,company_id,service_id) VALUES($1,$2,$3)`, [card, f.company, service]);
  await db.query(`INSERT INTO inventory.tech_card_items(tech_card_id,product_id,qty_per_service) VALUES($1,$2,4)`, [card, f.product]);
  const gate = await db.connect();
  let receipt, timer;
  try {
    await gate.query('BEGIN');
    const { rows: [{ pid }] } = await gate.query(`SELECT pg_backend_pid() AS pid FROM inventory.low_stock_alerts WHERE id=$1 FOR SHARE`, [first.id]);
    receipt = f.receipt(3);
    const blockedReceipt = await waitForLock(pid, 'UPDATE inventory.low_stock_alerts a SET resolved_at = clock_timestamp()%');
    await scan(null);
    assert.equal((await f.mine()).data.items[0].id, first.id, 'До commit кабинет видит прежний эпизод');
    await db.query(`INSERT INTO bookings.booking_events_outbox(event_type,booking_id,company_id,payload) VALUES('booking.completed',$1,$2,'{}')`, [booking, f.company]);
    timer = startConsumeWorker(pino({ level: 'silent' }));
    await waitForLock(blockedReceipt.pid, 'SELECT id FROM inventory.products%FOR NO KEY UPDATE%');
  } finally {
    await gate.query('ROLLBACK');
    gate.release();
    clearInterval(timer);
    if (receipt) assert.equal((await receipt).status, 201);
  }
  await eventually(async () => (await db.query(`SELECT published_at FROM bookings.booking_events_outbox WHERE booking_id=$1`, [booking])).rows[0]?.published_at,
    'Воркер проводит автосписание после освобождения товара');
  await scan(null);
  const after = (await f.mine()).data.items[0];
  assert.notEqual(after.id, first.id);
  assert.equal(after.stock_qty, 1, 'Автосписание учитывает только уже проведённую приёмку');
});

test('Повтор старого PUT после A → B не откатывает назначение', async () => {
  const f = await fixture();
  const empty = (await f.config()).data;
  // При RED используем прежний wire format, чтобы доказать откат, а не только несовместимость схем.
  const initial = { user_id: f.a, ...(Object.hasOwn(empty, 'assignment_id') && { expected_assignment_id: empty.assignment_id }) };
  const a = await f.put(initial);
  assert.equal(a.status, 200);
  const b = await f.put({ user_id: f.b, ...(Object.hasOwn(a.data, 'assignment_id') && { expected_assignment_id: a.data.assignment_id }) });
  assert.equal(b.status, 200);
  const replay = await f.put(initial);
  assert.equal((await f.config()).data.user_id, f.b, 'Старый запрос не имеет права переписать B');
  assert.equal(replay.status, 409);
  assert.equal(replay.data.code, 'ASSIGNMENT_CHANGED');
  assert.equal(empty.assignment_id, null);
  assert.notEqual(a.data.assignment_id, b.data.assignment_id);
  assert.equal((await f.call('PUT', 'low-stock/config', { user_id: f.a, expected_assignment_id: b.data.assignment_id }, f.b, 'owner')).status, 403);
  const unchanged = await f.put({ user_id: f.b, expected_assignment_id: b.data.assignment_id });
  assert.deepEqual(unchanged, b, 'Сохранение того же сотрудника не создаёт новый эпизод назначения');
  assert.equal((await f.put({ user_id: f.a })).status, 400, 'Версия обязательна');
  await db.query(`UPDATE users.users SET is_active=false WHERE id=$1`, [f.b]);
  const inactive = (await f.config()).data;
  assert.equal(inactive.assignment_id, b.data.assignment_id, 'Неактивность не превращает существующую запись в отсутствие');
  assert.equal((await f.mine(f.b)).data.assigned, false);
  const next = await Promise.all([f.put({ user_id: f.a, expected_assignment_id: inactive.assignment_id }),
    f.put({ user_id: null, expected_assignment_id: inactive.assignment_id })]);
  assert.deepEqual(next.map(r => r.status).sort(), [200, 409]);
  const saved = next.find(r => r.status === 200).data;
  assert.deepEqual((await f.config()).data, saved);
  const cleared = saved.user_id === null ? saved : (await f.put({ user_id: null, expected_assignment_id: saved.assignment_id })).data;
  assert.equal(cleared.user_id, null);
  assert.ok(cleared.assignment_id, 'Снятие назначения не возвращает состояние «строки никогда не было»');
  assert.equal((await f.put(initial)).status, 409);
});