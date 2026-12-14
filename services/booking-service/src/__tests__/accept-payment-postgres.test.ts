import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import { Pool } from 'pg';
import { SignJWT } from 'jose';
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';

// Собственные пулы max=1: HTTP finance не должен ждать заблокированную booking-строку.
vi.mock('../db', async () => { const { Pool } = await import('pg'); return { pool: new Pool({ connectionString: process.env.ACCEPT_PAYMENT_TEST_DATABASE_URL, max: 1, connectionTimeoutMillis: 1500 }) }; });
vi.mock('../../../finance-service/src/db', async () => { const { Pool } = await import('pg'); return { pool: new Pool({ connectionString: process.env.ACCEPT_PAYMENT_TEST_DATABASE_URL, max: 1, connectionTimeoutMillis: 1500 }) }; });
vi.mock('../notify', () => ({ notifyMasterNewBooking: vi.fn() }));
vi.mock('../mailer', () => ({ sendMail: vi.fn(), buildReviewEmail: vi.fn() }));

const databaseUrl = process.env.ACCEPT_PAYMENT_TEST_DATABASE_URL;
describe.skipIf(!databaseUrl)('Приём оплаты: настоящие HTTP/JWT/PostgreSQL', () => {
  let db: Pool, bookingPool: Pool, financePool: Pool, lock: import('pg').PoolClient;
  let bookingServer: Server, financeServer: Server, url: string, financeUrl: string;
  let company = randomUUID(); const actor = randomUUID();
  let booking: string, account: string, clientId: string;
  const secret = 'unit_test_secret_minimum_32_characters_long_xxxx';
  const limited = { 'bookings.edit': true, 'bookings.accept_payment': true, 'finance.view': false, 'finance.manage': false };
  async function token(permissions = limited, role = 'admin', tenant = company, sub = actor) {
    return new SignJWT({ type: 'access', company_id: tenant, role, permissions }).setProtectedHeader({ alg: 'HS256' }).setSubject(sub).setIssuedAt().setExpirationTime('5m').sign(new TextEncoder().encode(secret));
  }
  async function call(base: string, path: string, access: string, body?: unknown, method = body === undefined ? 'GET' : 'POST') {
    const response = await fetch(base + path, { method, headers: { authorization: `Bearer ${access}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(4000) });
    return { status: response.status, body: await response.json() };
  }
  async function pay(access?: string, body: unknown = { payment_method: 'cash' }) { return call(url, `/api/bookings/${booking}/complete`, access ?? await token(), body); }
  beforeAll(async () => {
    // До любого соединения; не доверяем query options/чужой общей fixture-базе.
    const parsed = new URL(databaseUrl!);
    if (parsed.hostname !== '127.0.0.1' || parsed.port !== '55617' || parsed.pathname !== '/samaya_accept_payment_test' || parsed.search || parsed.hash) throw new Error('Только opt-in отдельная samaya_accept_payment_test@127.0.0.1:55617');
    db = new Pool({ connectionString: databaseUrl, max: 3 });
    const actual = (await db.query('SELECT current_database() AS db, inet_server_port() AS port, host(inet_server_addr()) AS addr')).rows[0];
    expect(actual).toEqual({ db: 'samaya_accept_payment_test', port: 55617, addr: '127.0.0.1' });
    lock = await db.connect();
    await lock.query("SET lock_timeout='3s'");
    await lock.query('SELECT pg_advisory_lock(761814122)');
    const financePath = '../../../finance-service/src/index';
    const { createRequire } = await import('node:module');
    const financeExpress = createRequire(import.meta.url)('../../../finance-service/node_modules/express');
    const oldListen = financeExpress.application.listen;
    let financeApp: express.Express | undefined;
    financeExpress.application.listen = function(this: express.Express) { financeApp = this; return { close: () => {} } as unknown as Server; };
    try { await import(financePath); } finally { financeExpress.application.listen = oldListen; }
    financeApp!.listen = oldListen;
    financeServer = await new Promise<Server>((resolve) => { const s = financeApp!.listen(0, '127.0.0.1', () => resolve(s)); });
    financeUrl = `http://127.0.0.1:${(financeServer.address() as AddressInfo).port}`;
    const { config } = await import('../config'); config.FINANCE_SERVICE_URL = financeUrl;
    const { app } = await import('../index');
    bookingServer = await new Promise<Server>((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
    url = `http://127.0.0.1:${(bookingServer.address() as AddressInfo).port}`;
    bookingPool = (await import('../db')).pool;
    const financeDbPath = '../../../finance-service/src/db'; financePool = (await import(financeDbPath)).pool;
  });
  // Финансовая история immutable: отдельный tenant на тест, строки остаются только в opt-in БД.
  beforeEach(async () => {
    company = randomUUID(); booking = randomUUID(); account = randomUUID(); clientId = randomUUID(); const master = randomUUID();
    await db.query(`INSERT INTO salons.company_profile(company_id,settings_jsonb) VALUES($1,'{"bonus":{"enabled":true,"accrual_rate":5}}')`, [company]);
    await db.query(`INSERT INTO clients.clients(id,company_id,phone,full_name,bonus_balance,balance) VALUES($1,$2,'fixture-only','fixture-only',200,3000)`, [clientId, company]);
    await db.query(`INSERT INTO salons.masters(id,company_id,display_name,user_id) VALUES($1,$2,'fixture-only',$3)`, [master, company, actor]);
    await db.query(`INSERT INTO finance.accounts(id,company_id,name,type) VALUES($1,$2,'fixture-only','cash')`, [account, company]);
    await db.query(`INSERT INTO bookings.bookings(id,company_id,master_id,client_id,starts_at,ends_at,total_price,status) VALUES($1,$2,$3,$4,'2099-01-05T06:00:00Z','2099-01-05T07:00:00Z',10000,'confirmed')`, [booking, company, master, clientId]);
  });
  afterAll(async () => {
    for (const s of [bookingServer, financeServer]) if (s) await new Promise<void>((resolve) => s.close(() => resolve()));
    if (bookingPool) await bookingPool.end(); if (financePool) await financePool.end();
    if (db) { if (lock) { await lock.query('SELECT pg_advisory_unlock(761814122)'); lock.release(); } await db.end(); }
  });
  it.each([
    { ...limited, 'bookings.accept_payment': false },
    { ...limited, 'bookings.edit': false },
    { ...limited, 'bookings.accept_payment': false, 'finance.view': true },
  ])('нет нужной пары прав: 403 до любых записей (%j)', async (permissions) => {
    const result = await pay(await token(permissions));
    expect(result.status).toBe(403);
    expect(result.body.code).toBe('PAYMENT_PERMISSION_DENIED');
    expect(result.body.required).toBe('bookings.accept_payment');
    for (const table of ['finance.operations', 'bookings.booking_payments', 'bookings.booking_events_outbox', 'clients.bonus_operations', 'clients.balance_operations', 'salary.booking_accrued', 'salary.accruals']) {
      expect((await db.query(`SELECT COUNT(*)::int AS n FROM ${table} WHERE company_id=$1`, [company])).rows[0].n).toBe(0);
    }
    expect((await db.query('SELECT status,paid_at FROM bookings.bookings WHERE id=$1', [booking])).rows[0]).toEqual({ status: 'confirmed', paid_at: null });
  });
  it.each(['owner', 'admin', 'master'])('совместимость %s: owner/fullfinance со старым JWT без accept', async (role) => {
    const access = await token({ 'bookings.edit': true, 'finance.view': true, 'finance.manage': true } as typeof limited, role);
    expect((await pay(access)).status).toBe(200);
  });
  it('owner не зависит от флагов; старый staff JWT без permissions не даёт кассу', async () => {
    const old = await new SignJWT({ type: 'access', company_id: company, role: 'admin' }).setProtectedHeader({ alg: 'HS256' })
      .setSubject(actor).setIssuedAt().setExpirationTime('5m').sign(new TextEncoder().encode(secret));
    expect((await pay(old)).status).toBe(403);
    expect((await pay(await token({ 'bookings.edit': false, 'bookings.accept_payment': false, 'finance.view': false, 'finance.manage': false }, 'owner'))).status).toBe(200);
  });
  it.each(['client', 'unknown'])('%s не становится кассиром даже со всеми флагами', async (role) => {
    expect((await pay(await token(limited, role))).status).toBe(403);
    expect((await db.query('SELECT COUNT(*)::int AS n FROM finance.operations WHERE company_id=$1', [company])).rows[0].n).toBe(0);
  });
  it('чужая компания и чужой master не дают провести запись', async () => {
    expect((await pay(await token(limited, 'admin', randomUUID()))).status).toBe(409);
    expect((await pay(await token(limited, 'master', company, randomUUID()))).status).toBe(403);
    expect((await db.query('SELECT COUNT(*)::int AS n FROM bookings.booking_payments WHERE booking_id=$1', [booking])).rows[0].n).toBe(0);
  });
  it('статус canceled остаётся запрещённым, PATCH не закрывает оплату', async () => {
    const access = await token();
    expect((await call(url, `/api/bookings/${booking}`, access, { status: 'completed', paid_at: new Date().toISOString() }, 'PATCH')).status).toBe(400);
    await db.query(`UPDATE bookings.bookings SET status='canceled' WHERE id=$1`, [booking]);
    expect((await pay(access)).status).toBe(409);
  });
  it('balance требует того же права и не создаёт income', async () => {
    await db.query('UPDATE clients.clients SET balance=20000 WHERE id=$1', [clientId]);
    expect((await pay(await token({ ...limited, 'bookings.accept_payment': false }), { payment_method: 'balance' })).status).toBe(403);
    expect((await pay(undefined, { payment_method: 'balance' })).status).toBe(200);
    expect(Number((await db.query('SELECT balance FROM clients.clients WHERE id=$1', [clientId])).rows[0].balance)).toBe(10000);
    expect((await db.query('SELECT COUNT(*)::int AS n FROM finance.operations WHERE company_id=$1', [company])).rows[0].n).toBe(0);
  });
  it('две cash-части сохраняются, но агрегируются в один income', async () => {
    expect((await pay(undefined, { payments: [{ method: 'cash', amount: 6000 }, { method: 'cash', amount: 4000 }] })).status).toBe(200);
    expect((await db.query('SELECT COUNT(*)::int AS n FROM bookings.booking_payments WHERE booking_id=$1', [booking])).rows[0].n).toBe(2);
    expect((await db.query('SELECT amount::float8 AS amount FROM finance.operations WHERE company_id=$1', [company])).rows).toEqual([{ amount: 10000 }]);
  });
  it('ошибка второй кассовой части откатывает весь финансовый набор', async () => {
    const result = await pay(undefined, { payments: [{ method: 'cash', amount: 6000 }, { method: 'online', amount: 4000 }] });
    expect(result.status).toBe(409); expect(result.body.code).toBe('NO_ACCOUNT');
    expect((await db.query('SELECT COUNT(*)::int AS n FROM finance.operations WHERE company_id=$1', [company])).rows[0].n).toBe(0);
    expect(Number((await db.query('SELECT current_balance FROM finance.accounts WHERE id=$1', [account])).rows[0].current_balance)).toBe(0);
    expect((await db.query('SELECT COUNT(*)::int AS n FROM finance.operation_audit WHERE company_id=$1', [company])).rows[0].n).toBe(0);
  });
  it('параллельное проведение и повтор не удваивают платежи', async () => {
    const access = await token();
    expect((await Promise.all([pay(access), pay(access)])).map((r) => r.status).sort()).toEqual([200, 409]);
    expect((await pay(access)).status).toBe(409);
    expect((await db.query('SELECT COUNT(*)::int AS n FROM finance.operations WHERE company_id=$1', [company])).rows[0].n).toBe(1);
    expect((await db.query('SELECT COUNT(*)::int AS n FROM bookings.booking_payments WHERE booking_id=$1', [booking])).rows[0].n).toBe(1);
  });
  it('потерянный ответ после finance COMMIT: локальный rollback и повтор без новых движений', async () => {
    const original = globalThis.fetch;
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const response = await original(input, init);
      if (String(input) === financeUrl + '/internal/booking-payments') { expect(response.status).toBe(201); throw new TypeError('fixture: response lost after COMMIT'); }
      return response;
    });
    try { expect((await pay()).status).toBe(502); } finally { spy.mockRestore(); }
    expect((await db.query('SELECT status,paid_at FROM bookings.bookings WHERE id=$1', [booking])).rows[0]).toEqual({ status: 'confirmed', paid_at: null });
    expect((await db.query('SELECT COUNT(*)::int AS n FROM bookings.booking_payments WHERE booking_id=$1', [booking])).rows[0].n).toBe(0);
    expect((await pay()).status).toBe(200);
    expect((await db.query('SELECT COUNT(*)::int AS n FROM finance.operations WHERE company_id=$1', [company])).rows[0].n).toBe(1);
    expect(Number((await db.query('SELECT current_balance FROM finance.accounts WHERE id=$1', [account])).rows[0].current_balance)).toBe(10000);
  });
  it('внешний COMMIT + поздний локальный rollback: другая сумма конфликтует; исходный повтор восстанавливается', async () => {
    const body = { payments: [{ method: 'cash', amount: 6000 }, { method: 'balance', amount: 4000 }] };
    const first = await pay(undefined, body); expect(first.status).toBe(400); expect(first.body.code).toBe('INSUFFICIENT_BALANCE');
    expect((await pay(undefined, { payment_method: 'cash' })).status).toBe(409);
    await db.query('UPDATE clients.clients SET balance=5000 WHERE id=$1', [clientId]);
    expect((await pay(undefined, body)).status).toBe(200);
    expect((await db.query('SELECT amount::float8 AS amount FROM finance.operations WHERE company_id=$1', [company])).rows).toEqual([{ amount: 6000 }]);
    expect(Number((await db.query('SELECT balance FROM clients.clients WHERE id=$1', [clientId])).rows[0].balance)).toBe(1000);
  });
  async function signedIntent(changes: Record<string, unknown> = {}, rawAccessKey = false) {
    const { createHmac } = await import('node:crypto');
    const now = Math.floor(Date.now() / 1000);
    const payload = { type: 'booking_payment_intent', purpose: 'booking.complete', iss: 'booking-service', aud: 'finance-service:booking-payments',
      sub: actor, actor_id: actor, company_id: company, booking_id: booking, iat: now, exp: now + 60,
      payments: [{ method: 'cash', cents: 1000000 }], payable_cents: 1000000, op_date: new Date().toISOString().slice(0, 10), ...changes };
    return new SignJWT(payload).setProtectedHeader({ alg: 'HS256', typ: 'booking-payment+jwt' }).sign(rawAccessKey ? new TextEncoder().encode(secret) : createHmac('sha256', secret).update('samaya/booking-payment-intent/v1').digest());
  }
  it.each([
    { purpose: 'booking.refund' }, { aud: 'salary-service' }, { iss: 'user-service' },
    { exp: 1, iat: 0 }, { exp: 9999999999 }, { actor_id: '00000000-0000-4000-8000-000000000001' },
    { payments: [{ method: 'cash', cents: 999999 }] },
    { payments: [{ method: 'cash', cents: 500000 }, { method: 'cash', cents: 500000 }] },
    { account_id: '00000000-0000-4000-8000-000000000001' },
  ])('неверный purpose/audience/issuer/lifetime/actor/canonical payload запрещён (%j)', async (changes) => {
    const result = await call(financeUrl, '/internal/booking-payments', await token(), { intent: await signedIntent(changes) });
    expect(result.status).toBe(403);
    expect((await db.query('SELECT COUNT(*)::int AS n FROM finance.operations WHERE company_id=$1', [company])).rows[0].n).toBe(0);
  });
  it('access JWT, raw JWT key, unsigned body overrides и подмена байтов не принимаются', async () => {
    const valid = await signedIntent(); const pieces = valid.split('.');
    const forged = [pieces[0], Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(pieces[1], 'base64url').toString()), company_id: randomUUID() })).toString('base64url'), pieces[2]].join('.');
    for (const body of [{ intent: await token() }, { intent: await signedIntent({}, true) }, { intent: forged },
      { intent: valid, account_id: account }, { intent: valid, amount: 1 }, { intent: valid, source_type: 'salary_payout' }, {}]) {
      expect((await call(financeUrl, '/internal/booking-payments', await token(), body)).status).toBe(403);
    }
    expect((await db.query('SELECT COUNT(*)::int AS n FROM finance.operations WHERE company_id=$1', [company])).rows[0].n).toBe(0);
  });
  it('узкий receipt не содержит названий/балансов; конкурентный replay и конфликт суммы', async () => {
    const intent = await signedIntent();
    financePool.options.max = 3;
    try {
      const replies = await Promise.all([call(financeUrl, '/internal/booking-payments', '', { intent }), call(financeUrl, '/internal/booking-payments', '', { intent })]);
      expect(replies.map((r) => r.status).sort()).toEqual([200, 201]);
      expect(replies[0].body).toEqual(replies[1].body);
      expect(Object.keys(replies[0].body.receipts[0]).sort()).toEqual(['account_id', 'amount', 'id', 'method', 'source_id', 'source_type']);
      const conflict = await signedIntent({ payments: [{ method: 'cash', cents: 999999 }], payable_cents: 999999 });
      expect((await call(financeUrl, '/internal/booking-payments', '', { intent: conflict })).status).toBe(409);
      expect((await db.query('SELECT COUNT(*)::int AS n FROM finance.operations WHERE company_id=$1', [company])).rows[0].n).toBe(1);
    } finally { financePool.options.max = 1; }
  });
  it('удалённый receipt не оживает на повторе', async () => {
    const intent = await signedIntent();
    expect((await call(financeUrl, '/internal/booking-payments', '', { intent })).status).toBe(201);
    const tx = await db.connect();
    try { await tx.query('BEGIN'); await tx.query("SELECT set_config('finance.actor_user_id',$1,true)", [actor]);
      await tx.query('UPDATE finance.operations SET is_deleted=TRUE WHERE company_id=$1', [company]); await tx.query('COMMIT');
    } finally { tx.release(); }
    expect((await call(financeUrl, '/internal/booking-payments', '', { intent })).status).toBe(409);
    expect((await db.query('SELECT COUNT(*)::int AS n FROM finance.operations WHERE company_id=$1', [company])).rows[0].n).toBe(1);
  });
  it('гонка с обычным income не подтверждает чужой account под узким receipt', async () => {

    // id глобально уникален, поэтому отдельный id с максимальным первым сегментом.
    const other = 'ffffffff-' + randomUUID().slice(9);
    await db.query(`INSERT INTO finance.accounts(id,company_id,name,type) VALUES($1,$2,'fixture-other','cash')`, [other, company]);
    const intent = await signedIntent();
    const { createHash } = await import('node:crypto');
    const note = 'booking-payment:v1:' + createHash('sha256').update(JSON.stringify({ company_id: company, booking_id: booking,
      payments: [{ method: 'cash', cents: 1000000 }], payable_cents: 1000000 })).digest('hex');
    const blocker = await db.connect(); financePool.options.max = 3;
    let pending: ReturnType<typeof call> | undefined;
    try {
      await blocker.query('BEGIN'); await blocker.query('SELECT id FROM finance.accounts WHERE id=$1 FOR UPDATE', [account]);
      pending = call(financeUrl, '/internal/booking-payments', '', { intent });
      let waiting = false;
      for (let i = 0; i < 100; i++) {
        waiting = (await db.query(`SELECT 1 FROM pg_stat_activity WHERE wait_event_type='Lock' AND query LIKE 'SELECT id,type FROM finance.accounts%'`)).rowCount! > 0;
        if (waiting) break;
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      expect(waiting).toBe(true);
      const income = await call(financeUrl, '/api/finance/operations/income', await token({ 'bookings.edit': true, 'finance.view': true, 'finance.manage': true } as typeof limited),
        { account_id: other, amount: 10000, op_date: new Date().toISOString().slice(0, 10), source_type: 'booking_sale:cash', source_id: booking, note });
      expect(income.status).toBe(201);
      await blocker.query('COMMIT');
      expect((await pending).status).toBe(409);
      expect(Number((await db.query('SELECT current_balance FROM finance.accounts WHERE id=$1', [account])).rows[0].current_balance)).toBe(0);
    } finally { await blocker.query('ROLLBACK'); blocker.release(); if (pending) await pending.catch(() => undefined); financePool.options.max = 1; }
  });
  it('неполный receipt не дополняется новым движением', async () => {
    await db.query(`INSERT INTO finance.operations(company_id,account_id,kind,amount,op_date,created_by_user_id,source_type,source_id,balance_delta) VALUES($1,$2,'income',6000,CURRENT_DATE,$3,'booking_sale:cash',$4,6000)`, [company, account, actor, booking]);
    const intent = await signedIntent({ payments: [{ method: 'cash', cents: 600000 }, { method: 'online', cents: 400000 }] });
    expect((await call(financeUrl, '/internal/booking-payments', '', { intent })).status).toBe(409);
    expect((await db.query('SELECT COUNT(*)::int AS n FROM finance.operations WHERE company_id=$1', [company])).rows[0].n).toBe(1);
  });
  it('неполный успешный ответ finance не подтверждает локальную продажу', async () => {
    const original = globalThis.fetch;
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const response = await original(input, init);
      return String(input) === financeUrl + '/internal/booking-payments' ? new Response('{}', { status: 201 }) : response;
    });
    try { expect((await pay()).status).toBe(502); } finally { spy.mockRestore(); }
    expect((await db.query('SELECT status,paid_at FROM bookings.bookings WHERE id=$1', [booking])).rows[0]).toEqual({ status: 'confirmed', paid_at: null });
    expect((await pay()).status).toBe(200);
  });
  it('недоступный пул finance возвращает HTTP ошибку, а не зависший async-handler', async () => {
    const connect = vi.spyOn(financePool, 'connect').mockRejectedValueOnce(new Error('fixture: pool unavailable') as never);
    try { expect((await call(financeUrl, '/internal/booking-payments', '', { intent: await signedIntent() })).status).toBe(500); }
    finally { connect.mockRestore(); }
  });
  it('сумма частей с расхождением в копейку отклоняется до finance', async () => {
    expect((await pay(undefined, { payments: [{ method: 'cash', amount: 9999.99 }] })).status).toBe(400);
    expect((await db.query('SELECT COUNT(*)::int AS n FROM finance.operations WHERE company_id=$1', [company])).rows[0].n).toBe(0);
  });
  it('ограниченный admin проводит 10000 cash, но не получает обычные финансы', async () => {
    const access = await token(); const result = await pay(access);
    expect(result.status, JSON.stringify(result.body)).toBe(200);
    const saved = (await db.query(`SELECT status,paid_at,bonus_accrual::float8 AS bonus FROM bookings.bookings WHERE id=$1`, [booking])).rows[0];
    expect(saved.status).toBe('completed'); expect(saved.paid_at).toBeTruthy(); expect(saved.bonus).toBe(500);
    expect((await db.query(`SELECT method,amount::float8 AS amount FROM bookings.booking_payments WHERE booking_id=$1`, [booking])).rows).toEqual([{ method: 'cash', amount: 10000 }]);
    expect((await db.query(`SELECT kind,amount::float8 AS amount,source_type,source_id FROM finance.operations WHERE company_id=$1`, [company])).rows).toEqual([{ kind: 'income', amount: 10000, source_type: 'booking_sale:cash', source_id: booking }]);
    expect(Number((await db.query(`SELECT current_balance FROM finance.accounts WHERE id=$1`, [account])).rows[0].current_balance)).toBe(10000);
    expect((await call(financeUrl, '/api/finance/accounts', access)).status).toBe(403);
    expect((await call(financeUrl, '/api/finance/operations/income', access, { account_id: account, amount: 1, op_date: '2026-12-14' })).status).toBe(403);
    for (const path of ['/api/finance/operations', '/api/finance/summary', '/api/finance/certificates']) expect((await call(financeUrl, path, access)).status).toBe(403);
    for (const path of ['/api/finance/operations/expense', '/api/finance/operations/transfer', '/api/finance/accounts', '/api/finance/certificates']) expect((await call(financeUrl, path, access, {})).status).toBe(403);
    expect((await db.query('SELECT bonus_balance::float8 AS bonus,balance::float8 AS balance FROM clients.clients WHERE id=$1', [clientId])).rows[0]).toEqual({ bonus: 700, balance: 3000 });
    expect((await db.query('SELECT kind,amount::float8 AS amount FROM clients.bonus_operations WHERE company_id=$1', [company])).rows).toEqual([{ kind: 'accrual', amount: 500 }]);
  });
});
