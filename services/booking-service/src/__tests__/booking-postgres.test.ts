import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomUUID } from 'node:crypto';
const state = vi.hoisted(() => ({ company: '', role: 'admin' }));
vi.mock('../db', async () => {
  const { Pool } = await import('pg');
  return { pool: new Pool({ connectionString: process.env.BOOKING_TEST_DATABASE_URL ?? 'postgres://invalid', max: 8 }) };
});
vi.mock('../notify', () => ({ notifyMasterNewBooking: vi.fn() }));
vi.mock('../middleware', async (original) => ({
  ...await original<typeof import('../middleware')>(),
  authenticate: (req: any, _res: any, next: any) => {
    req.auth = { company_id: state.company, role: state.role, sub: state.company, permissions: { 'bookings.add': true, 'bookings.edit': true, 'bookings.accept_payment': true } }; next();
  },
}));
import { pool } from '../db';
import bookings from '../routes/bookings';
import slots from '../routes/slots';
import publicRoutes from '../routes/public';
import { errorHandler } from '../middleware';

describe.skipIf(!process.env.BOOKING_TEST_DATABASE_URL)('PostgreSQL: запись/перенос/возврат', () => {
  let master: string, service: string, clientId: string;
  let server: Server, url: string;
  let isolatedLock: import('pg').PoolClient | undefined;
  beforeAll(async () => {
    const database = new URL(process.env.BOOKING_TEST_DATABASE_URL!);
    if (!['127.0.0.1', 'localhost'].includes(database.hostname)
      || database.search || database.hash || !((database.port === '55436' && database.pathname === '/samaya_release_test')
        || (database.port === '55591' && database.pathname === '/samaya_backdate_test')
        || (database.hostname === '127.0.0.1' && database.port === '55617' && database.pathname === '/samaya_accept_payment_test'))) {
      throw new Error('Проверки записи разрешены только в локальных samaya_release_test:55436 / samaya_backdate_test:55591');
    }
    state.company = randomUUID();
    if (database.port === '55617') {
      expect((await pool.query('SELECT current_database() AS db, inet_server_port() AS port, host(inet_server_addr()) AS addr')).rows[0])
        .toEqual({ db: 'samaya_accept_payment_test', port: 55617, addr: '127.0.0.1' });
      isolatedLock = await pool.connect();
      await isolatedLock.query('SELECT pg_advisory_lock(761814122)');
    }
    const app = express(); app.use(express.json()); app.use('/slots', slots); app.use('/public', publicRoutes); app.use('/bookings', bookings); app.use(errorHandler);
    await new Promise<void>((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  async function cleanup() {
    for (const table of ['bookings.booking_audit', 'bookings.booking_events_outbox', 'clients.balance_operations', 'clients.bonus_operations', 'salary.booking_accrued', 'salary.accruals', 'bookings.booking_payments', 'bookings.time_blocks', 'bookings.bookings', 'salons.masters', 'salons.services', 'clients.clients', 'salons.company_profile']) {
      await pool.query(`DELETE FROM ${table} WHERE company_id = $1`, [state.company]);
    }
  }
  afterAll(async () => { if (state.company) await cleanup(); if (isolatedLock) { await isolatedLock.query('SELECT pg_advisory_unlock(761814122)'); isolatedLock.release(); } await pool.end(); if (server) await new Promise<void>((resolve) => { server.close(() => resolve()); }); });
  beforeEach(async () => {
    await cleanup(); state.role = 'admin'; master = randomUUID(); service = randomUUID(); clientId = randomUUID();
    await pool.query(`INSERT INTO salons.company_profile(company_id,timezone) VALUES($1,'Europe/Moscow')`, [state.company]);
    await pool.query(`INSERT INTO salons.masters(id,company_id,display_name) VALUES($1,$2,'booking-test')`, [master,state.company]);
    await pool.query(`INSERT INTO salons.services(id,company_id,name,price,duration_minutes) VALUES($1,$2,'booking-test',1000,90)`, [service,state.company]);
    await pool.query(`INSERT INTO clients.clients(id,company_id,phone,full_name) VALUES($1,$2,'+79990000000','booking-test')`, [clientId,state.company]);
    await pool.query(`INSERT INTO salons.master_schedules(company_id,master_id,work_date,start_time,end_time,city) VALUES($1,$2,'2099-01-05','09:00','12:00','Каспийск'),($1,$2,'2099-01-06','09:00','10:00','Москва')`, [state.company,master]);
  });
  async function call(path: string, method = 'GET', body?: unknown) {
    const response = await fetch(url + path, { method, headers: { 'Content-Type':'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status:response.status, body:await response.json() };
  }
  async function create(overrides: Record<string, unknown> = {}) {
    return call('/bookings','POST',{ master_id:master,client_id:clientId,service_ids:[service],starts_at:'2099-01-05T09:00:00+03:00',city:'Каспийск',...overrides });
  }
  async function paid() {
    const made = await create(); expect(made.status).toBe(201);
    const id = made.body.id;
    await pool.query(`UPDATE bookings.bookings SET status='completed',paid_at=NOW(),completed_at=NOW(),payment_method='card' WHERE id=$1`,[id]);
    await pool.query(`INSERT INTO bookings.booking_payments(company_id,booking_id,method,amount) VALUES($1,$2,'card',1000)`,[state.company,id]);
    return id;
  }
  it('проведение сохраняет абсолютную скидку и списывает с баланса только остаток', async () => {
    const made = await create({discount_amount:100});
    await pool.query('UPDATE clients.clients SET balance=2000 WHERE id=$1',[clientId]);
    const sale=await call(`/bookings/${made.body.id}/complete`,'POST',{payment_method:'balance'});
    expect(sale.status).toBe(200);
    expect(sale.body.paid_amount).toBe(900);
    expect(Number(sale.body.discount_amount)).toBe(100);
  });
  it('абсолютная правка процентной скидки сохраняется при проведении', async () => {
    const made=await create({discount_pct:10});
    const saved=await call(`/bookings/${made.body.id}`,'PATCH',{discount_amount:200});
    expect(saved.status).toBe(200);
    expect(Number(saved.body.discount_pct)).toBe(0);
    await pool.query('UPDATE clients.clients SET balance=2000 WHERE id=$1',[clientId]);
    const sale=await call(`/bookings/${made.body.id}/complete`,'POST',{payment_method:'balance'});
    expect(sale.status).toBe(200);
    expect(sale.body.paid_amount).toBe(800);
    expect(Number(sale.body.discount_amount)).toBe(200);
  });

  it('подтверждает уже начавшуюся запись без переноса времени', async () => {
    const made = await create();
    await pool.query(`UPDATE bookings.bookings SET status='pending', starts_at='2020-01-05T06:00:00Z', ends_at='2020-01-05T07:30:00Z' WHERE id=$1`,[made.body.id]);
    const result = await call(`/bookings/${made.body.id}`,'PATCH',{status:'confirmed'});
    expect(result.status).toBe(200);
    expect(result.body.status).toBe('confirmed');
  });

  it('история сохраняет перераспределение цен услуг при неизменной общей сумме', async () => {
    const otherService = randomUUID();
    await pool.query(`INSERT INTO salons.services(id,company_id,name,price,duration_minutes) VALUES($1,$2,'Другая процедура',500,30)`,[otherService,state.company]);
    const made = await create({service_ids:[service,otherService],price_overrides:{[service]:500},duration_overrides:{[service]:30}});
    expect(made.status).toBe(201);
    const result = await call(`/bookings/${made.body.id}`,'PATCH',{service_ids:[service,otherService],price_overrides:{[service]:600,[otherService]:400}});
    expect(result.status).toBe(200);
    const history = await call(`/bookings/${made.body.id}/history`);
    expect(history.body.items[0].changes.services.from).toContain('500');
    expect(history.body.items[0].changes.services.to).toContain('600');
  });

  it('публичный payload без city сохраняет город выбранной смены, явный неверный город отклоняется', async () => {
    const query = new URLSearchParams({company_id:state.company, master_id:master, date:'2099-01-05', service_ids:service});
    const available = await call('/slots?' + query);
    expect(available.status).toBe(200);
    const body = {company_id:state.company,master_id:master,service_ids:[service],starts_at:available.body.items[0].starts_at,
      client_phone:'+79990000000',client_name:'booking-test',pd_consent:true};
    expect((await call('/public/create','POST',{...body,city:'Москва'})).status).toBe(400);
    const made = await call('/public/create','POST',body);
    expect(made.status).toBe(201);
    expect(made.body.city).toBe('Каспийск');
    expect((await pool.query('SELECT city FROM bookings.bookings WHERE id=$1',[made.body.booking_id])).rows[0].city).toBe('Каспийск');
  });

  it('сохраняет город и выдаёт слоты через пять минут, исключая запись целиком', async () => {
    const made = await create(); expect(made.status).toBe(201); expect(made.body.city).toBe('Каспийск');
    const q = new URLSearchParams({ company_id:state.company,master_id:master,date:'2099-01-05',service_ids:service,city:'Каспийск',exclude_booking_id:made.body.id });
    const found = await call(`/slots?${q}`);
    expect(found.status).toBe(200); expect(found.body.items).toHaveLength(19);
    expect(new Date(found.body.items[1].starts_at).getTime()-new Date(found.body.items[0].starts_at).getTime()).toBe(300000);
    q.set('city','Москва'); expect((await call(`/slots?${q}`)).body.items).toEqual([]);
    const list = await call('/bookings?from=2099-01-05&to=2099-01-05&city=Москва');
    expect(list.body.items).toEqual([]);
  });
  it('повторное сохранение состава не теряет индивидуальную длительность позиции', async () => {
    const made=await create({duration_overrides:{[service]:30}});
    const result=await call(`/bookings/${made.body.id}`,'PATCH',{service_ids:[service],starts_at:'2099-01-05T09:30:00+03:00'});
    expect(result.status).toBe(200); expect(result.body.ends_at).toBe('2099-01-05T07:00:00.000Z');
  });
  it('новая длительность проверяется и без повторной передачи service_ids', async () => {
    const made=await create();
    const result=await call(`/bookings/${made.body.id}`,'PATCH',{duration_overrides:{[service]:240}});
    expect(result.status).toBe(400); expect(result.body.code).toBe('OUTSIDE_SCHEDULE');
  });
  it('отклоняет 90 минут в 60-минутной смене, чужой город и нерабочую дату', async () => {
    const long = await create({ starts_at:'2099-01-06T09:00:00+03:00',city:'Москва' });
    expect(long.status).toBe(400); expect(long.body.code).toBe('OUTSIDE_SCHEDULE');
    expect((await create({city:'Москва'})).status).toBe(400);
    const made = await create();
    for (const starts_at of ['2099-01-06T09:00:00+03:00','2099-01-07T09:00:00+03:00']) {
      const response = await call(`/bookings/${made.body.id}`,'PATCH',{starts_at,city:'Москва'});
      expect(response.status).toBe(400); expect(response.body.code).toBe('OUTSIDE_SCHEDULE');
    }
  });
  it('перенос не пересекает запись и блокировку, включая соседние города', async () => {
    const first = await create({duration_overrides:{[service]:30}});
    const second = await create({starts_at:'2099-01-05T10:00:00+03:00',duration_overrides:{[service]:30}});
    const busy = await call(`/bookings/${second.body.id}`,'PATCH',{starts_at:'2099-01-05T09:15:00+03:00'});
    expect(busy.status).toBe(409);
    await pool.query(`INSERT INTO bookings.time_blocks(company_id,master_id,starts_at,ends_at,city) VALUES($1,$2,'2099-01-05T08:00:00Z','2099-01-05T08:30:00Z','Москва')`,[state.company,master]);
    const block = await call(`/bookings/${first.body.id}`,'PATCH',{starts_at:'2099-01-05T11:00:00+03:00'});
    expect(block.status).toBe(409); expect(block.body.code).toBe('TIME_BLOCKED');
  });
  it('без фильтра город не превращает legacy в Москву и public сохраняет выбранный город', async () => {
    const made = await call('/public/create','POST',{company_id:state.company,master_id:master,service_ids:[service],starts_at:'2099-01-05T09:00:00+03:00',city:'Каспийск',client_phone:'+79990000000',client_name:'booking-test',pd_consent:true});
    expect(made.status).toBe(201);
    const saved = await pool.query(`SELECT city FROM bookings.bookings WHERE id=$1`,[made.body.booking_id]);
    expect(saved.rows[0].city).toBe('Каспийск');
    const q = new URLSearchParams({company_id:state.company,master_id:master,date:'2099-01-06',service_ids:service,duration_overrides:JSON.stringify({[service]:30})});
    const found = await call(`/slots?${q}`); expect(found.body.items).toHaveLength(7); expect(found.body.meta.city).toBe('Москва');
  });
  it('даже оплаченная запись не переносится поверх активной записи', async () => {
    const id = await paid();
    const other = await create({starts_at:'2099-01-05T10:30:00+03:00'}); expect(other.status).toBe(201);
    const moved = await call(`/bookings/${id}`,'PATCH',{starts_at:'2099-01-05T10:00:00+03:00'});
    expect(moved.status).toBe(409); expect(moved.body.code).toBe('TIME_TAKEN');
  });
  it('отмена после частичного возврата сохраняет оплаты и сторнирует зарплату/бонусы только один раз', async () => {
    const id = await paid();
    expect((await call(`/bookings/${id}`,'PATCH',{discount_amount:200,refund_to_balance:true})).status).toBe(200);
    await pool.query(`UPDATE bookings.bookings SET bonus_spend=30,bonus_accrual=10 WHERE id=$1`,[id]);
    await pool.query(`UPDATE clients.clients SET bonus_balance=10 WHERE id=$1`,[clientId]);
    await pool.query(`INSERT INTO salary.accruals(company_id,master_id,amount,source_kind,source,source_booking_id) VALUES($1,$2,150,'auto_calc','booking_executor',$3)`,[state.company,master,id]);
    await pool.query(`INSERT INTO salary.booking_accrued(company_id,booking_id,accrued_total) VALUES($1,$2,150)`,[state.company,id]);
    const results = await Promise.all([1,2].map(()=>call(`/bookings/${id}/cancel`,'POST',{refund_to_balance:true})));
    expect(results.map(r=>r.status).sort()).toEqual([200,404]);
    const balances = await pool.query(`SELECT balance::float8 AS balance,bonus_balance::float8 AS bonus FROM clients.clients WHERE id=$1`,[clientId]);
    expect(balances.rows[0]).toEqual({balance:1000,bonus:30});
    const salary = await pool.query(`SELECT SUM(amount)::float8 AS total FROM salary.accruals WHERE company_id=$1`,[state.company]);
    expect(salary.rows[0].total).toBe(0);
    const marker = await pool.query(`SELECT 1 FROM salary.booking_accrued WHERE booking_id=$1`,[id]);
    expect(marker.rowCount).toBe(1);
    const payments = await pool.query(`SELECT COUNT(*)::int AS n FROM bookings.booking_payments WHERE booking_id=$1`,[id]);
    expect(payments.rows[0].n).toBe(1);
    expect((await call('/bookings?from=2099-01-05&to=2099-01-05')).body.items[0].paid_total).toBe(0);
  });
  it('не меняет основание уже начисленной зарплаты при той же общей сумме', async () => {
    const id=await paid();
    await pool.query(`INSERT INTO salary.accruals(company_id,master_id,amount,source,source_booking_id) VALUES($1,$2,150,'booking_executor',$3)`,[state.company,master,id]);
    const response=await call(`/bookings/${id}`,'PATCH',{manager_id:master});
    expect(response.status).toBe(409); expect(response.body.code).toBe('PAID_ADJUSTMENT_UNSUPPORTED');
  });
  it('ждёт текущий salary-worker и не возвращает переплату поверх начисления', async () => {
    const id = await paid(); const worker = await pool.connect();
    try {
      await worker.query('BEGIN');
      await worker.query(`INSERT INTO salary.booking_accrued(company_id,booking_id) VALUES($1,$2)`,[state.company,id]);
      await worker.query(`INSERT INTO salary.accruals(company_id,master_id,amount,source,source_booking_id) VALUES($1,$2,150,'booking_executor',$3)`,[state.company,master,id]);
      const pending = call(`/bookings/${id}`,'PATCH',{discount_amount:200,refund_to_balance:true});
      const prematurelyFinished = await Promise.race([pending.then(()=>true),new Promise<boolean>(r=>setTimeout(()=>r(false),80))]);
      await worker.query('COMMIT');
      const response = await pending;
      expect(prematurelyFinished).toBe(false);
      expect(response.status).toBe(409); expect(response.body.code).toBe('PAID_ADJUSTMENT_UNSUPPORTED');
      expect((await pool.query(`SELECT balance::float8 AS balance FROM clients.clients WHERE id=$1`,[clientId])).rows[0].balance).toBe(0);
    } finally { await worker.query('ROLLBACK'); worker.release(); }
  });
  it('отмена не превращает уже потраченные бонусы в неоговорённый долг и откатывает возврат денег', async () => {
    const id=await paid();
    await pool.query(`UPDATE bookings.bookings SET bonus_accrual=100 WHERE id=$1`,[id]);
    const result=await call(`/bookings/${id}/cancel`,'POST',{refund_to_balance:true});
    expect(result.status).toBe(409); expect(result.body.code).toBe('BONUS_ROLLBACK_REQUIRED');
    expect((await pool.query(`SELECT balance::float8 AS balance FROM clients.clients WHERE id=$1`,[clientId])).rows[0].balance).toBe(0);
    expect((await pool.query(`SELECT status FROM bookings.bookings WHERE id=$1`,[id])).rows[0].status).toBe('completed');
  });
  it('сертификат и отсутствие журнала оплаты отклоняются без движения денег', async () => {
    const id = await paid();
    await pool.query(`UPDATE bookings.booking_payments SET method='certificate' WHERE booking_id=$1`,[id]);
    let response = await call(`/bookings/${id}/cancel`,'POST',{refund_to_balance:true});
    expect(response.status).toBe(409); expect(response.body.code).toBe('CERTIFICATE_REFUND_UNSUPPORTED');
    await pool.query(`DELETE FROM bookings.booking_payments WHERE booking_id=$1`,[id]);
    response = await call(`/bookings/${id}/cancel`,'POST',{refund_to_balance:true});
    expect(response.status).toBe(409); expect(response.body.code).toBe('PAYMENT_HISTORY_REQUIRED');
    expect((await pool.query(`SELECT balance::float8 AS balance FROM clients.clients WHERE id=$1`,[clientId])).rows[0].balance).toBe(0);
    expect((await pool.query(`SELECT status FROM bookings.bookings WHERE id=$1`,[id])).rows[0].status).toBe('completed');
  });
  it('возврат требует явного режима и не разрешён мастеру', async () => {
    const id = await paid();
    expect((await call(`/bookings/${id}/cancel`,'POST',{refund:true})).body.code).toBe('PAID_NEEDS_REFUND');
    state.role='master';
    await pool.query(`UPDATE salons.masters SET user_id=$1 WHERE id=$2`,[state.company,master]);
    expect((await call(`/bookings/${id}/cancel`,'POST',{refund_to_balance:true})).status).toBe(403);
  });
  it('поздняя ошибка SQL откатывает и переплату, и документ, и снимки услуг', async () => {
    const id=await paid(); const errors=vi.spyOn(console,'error').mockImplementation(()=>{});
    try {
      const response=await call(`/bookings/${id}`,'PATCH',{service_ids:[service],price_overrides:{[service]:800},service_managers:{[service]:randomUUID()},refund_to_balance:true});
      expect(response.status).toBe(500);
    } finally { errors.mockRestore(); }
    expect((await pool.query(`SELECT balance::float8 AS balance FROM clients.clients WHERE id=$1`,[clientId])).rows[0].balance).toBe(0);
    expect((await pool.query(`SELECT total_price::float8 AS total FROM bookings.bookings WHERE id=$1`,[id])).rows[0].total).toBe(1000);
    expect((await pool.query(`SELECT price::float8 AS price FROM bookings.booking_services WHERE booking_id=$1`,[id])).rows[0].price).toBe(1000);
    expect((await pool.query(`SELECT 1 FROM clients.balance_operations WHERE booking_id=$1`,[id])).rowCount).toBe(0);
  });
  it('переплата возвращается ровно один раз, paid_total отражает остаток оплаты', async () => {
    const id = await paid();
    const responses = await Promise.all([1,2].map(()=>call(`/bookings/${id}`,'PATCH',{discount_amount:200,refund_to_balance:true})));
    expect(responses.map(r=>r.status)).toEqual([200,200]);
    expect(responses.map(r=>r.body.refunded_to_balance).sort((a,b)=>a-b)).toEqual([0,200]);
    const balance = await pool.query(`SELECT balance::float8 AS balance FROM clients.clients WHERE id=$1`,[clientId]);
    expect(balance.rows[0].balance).toBe(200);
    const list = await call('/bookings?from=2099-01-05&to=2099-01-05');
    expect(list.body.items[0].paid_total).toBe(800);
    const detail=await call(`/bookings/${id}`); expect(detail.body.paid_total).toBe(800); expect(detail.body.city).toBe('Каспийск');
  });
});
