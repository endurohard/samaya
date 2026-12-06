import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import type { Server } from 'node:http';
import { readFileSync } from 'node:fs';
import { pool } from '../db';
import { errorHandler } from '../middleware';
import operations from '../routes/operations';

const company = '10000000-0000-4000-8000-000000000001';
const actor = '10000000-0000-4000-8000-000000000002';
const account = '10000000-0000-4000-8000-000000000003';
const otherAccount = '10000000-0000-4000-8000-000000000004';
vi.mock('../jwt', () => ({ verifyAccess: async (token: string) => ({
  sub: token === 'editor' ? '10000000-0000-4000-8000-000000000005' : actor,
  company_id: token === 'foreign' ? '20000000-0000-4000-8000-000000000001' : company,
  role: token === 'master' ? 'master' : 'owner',
}) }));

// Только выделенная временная БД: схема тестов никогда не должна попасть на бой.
const enabled = process.env.FINANCE_TEST_DATABASE === 'isolated';
describe.skipIf(!enabled)('Расходы и неизменяемая история (PostgreSQL + HTTP)', () => {
  let server: Server;
  let base: string;
  async function call(path: string, method = 'GET', body?: unknown, token = 'owner') {
    const response = await fetch(base + path, { method, headers: {
      Authorization: `Bearer ${token}`, 'Content-Type': 'application/json',
    }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await response.text();
    return { status: response.status, data: (response.headers.get('content-type') || '').includes('json') ? JSON.parse(text) as any : text };
  }
  async function create(extra: object = {}) {
    const result = await call('/expense', 'POST', {
      account_id: account, amount: 100, op_date: '2026-12-06', note: 'Аренда', ...extra,
    });
    expect(result.status).toBe(201);
    return result.data.id as string;
  }
  beforeAll(async () => {
    await pool.query('DROP SCHEMA IF EXISTS finance CASCADE');
    await pool.query(`CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
      CREATE EXTENSION IF NOT EXISTS citext;
      CREATE SCHEMA IF NOT EXISTS users;
      CREATE TABLE IF NOT EXISTS users.companies(id uuid PRIMARY KEY);`);
    for (const name of ['006_finance.sql', '030_finance_source_and_delta.sql']) {
      await pool.query(readFileSync('../../database/migrations/' + name, 'utf8'));
    }
    await pool.query(`INSERT INTO finance.accounts(id,company_id,name,current_balance)
      VALUES ($1,$2,'До миграции',900)`, [account,company]);
    const legacy = await pool.query(`INSERT INTO finance.operations(company_id,account_id,kind,amount,op_date,created_by_user_id,balance_delta)
      VALUES ($1,$2,'expense',100,'2026-12-01',$3,-100) RETURNING *`, [company,account,actor]);
    await pool.query(readFileSync('../../database/migrations/086_finance_expense_audit.sql', 'utf8'));
    const preserved = await pool.query('SELECT * FROM finance.operations WHERE id=$1',[legacy.rows[0].id]);
    expect(preserved.rows).toEqual(legacy.rows);
    expect((await pool.query('SELECT * FROM finance.operation_audit')).rows).toEqual([]);
    expect(Number((await pool.query('SELECT current_balance FROM finance.accounts WHERE id=$1',[account])).rows[0].current_balance)).toBe(900);
    const app = express();
    app.use(express.json());
    app.use('/operations', operations);
    app.use(errorHandler);
    server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.on('listening', resolve));
    const address = server.address() as {port: number};
    base = `http://127.0.0.1:${address.port}/operations`;
  });
  beforeEach(async () => {
    // Пересоздаём только выделенную схему: защиту истории тесты не отключают.
    await pool.query('DROP SCHEMA IF EXISTS finance CASCADE');
    for (const name of ['006_finance.sql', '030_finance_source_and_delta.sql', '086_finance_expense_audit.sql']) {
      await pool.query(readFileSync('../../database/migrations/' + name, 'utf8'));
    }
    await pool.query(`INSERT INTO finance.accounts(id,company_id,name,initial_balance,current_balance)
      VALUES ($1,$2,'Касса',1000,1000),($3,$2,'Банк',500,500)`, [account,company,otherAccount]);
  });
  afterAll(async () => {
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
    await pool.end();
  });

  it('не даёт вручную изменить или удалить продажу/возврат интеграции', async () => {
    const source = { source_type: 'booking_refund:cash', source_id: '30000000-0000-4000-8000-000000000001' };
    const id = await create(source);
    expect((await call('/' + id, 'PATCH', { amount: 999 })).status).toBe(409);
    const removed = await call('/' + id, 'DELETE');
    expect(removed.status).toBe(409);
    expect(removed.data.code).toBe('OPERATION_NOT_EDITABLE');
    const retry = await create(source);
    expect(retry).toBe(id);
    const bal = await pool.query('SELECT current_balance FROM finance.accounts WHERE id=$1',[account]);
    expect(Number(bal.rows[0].current_balance)).toBe(900);
    expect((await call('/' + id + '/history')).data.items).toHaveLength(1);
  });

  it('отчёт показывает правки даже после переноса даты и удаления расхода', async () => {
    const id = await create();
    expect((await call('/' + id, 'PATCH', { op_date: '2027-01-02' })).status).toBe(200);
    const report = await call('/history?from=2026-12-06&to=2026-12-06&kind=expense&limit=1');
    expect(report.status).toBe(200);
    expect(report.data.items).toHaveLength(1);
    expect(report.data.has_more).toBe(true);
    expect(report.data.items[0]).toMatchObject({ action: 'update', operation_id: id,
      before: {op_date:'2026-12-06'}, after:{op_date:'2027-01-02'} });
    expect((await call('/' + id, 'DELETE', undefined, 'editor')).status).toBe(200);
    const history = await call('/' + id + '/history');
    expect(history.data.items).toHaveLength(3);
    expect(history.data.items[2]).toMatchObject({action:'delete',actor_user_id:'10000000-0000-4000-8000-000000000005',after:{is_deleted:true}});
    const balances = await pool.query('SELECT current_balance FROM finance.accounts WHERE id=$1', [account]);
    expect(Number(balances.rows[0].current_balance)).toBe(1000);
    const row = await pool.query('SELECT is_deleted FROM finance.operations WHERE id=$1',[id]);
    expect(row.rows[0].is_deleted).toBe(true);
  });

  it('проверяет сумму до копеек и принадлежность статьи/контрагента при создании', async () => {
    for (const amount of [0, -1, 0.001, 1000000000000]) {
      const result = await call('/expense', 'POST', {account_id:account,amount,op_date:'2026-12-06'});
      expect(result.status).toBe(400);
    }
    const foreignId = '50000000-0000-4000-8000-000000000001';
    await pool.query(`INSERT INTO finance.cashflow_categories(id,company_id,name,kind)
      VALUES ($1,'20000000-0000-4000-8000-000000000001','Чужая','expense') ON CONFLICT DO NOTHING`, [foreignId]);
    const result = await call('/expense', 'POST', {account_id:account,amount:100,op_date:'2026-12-06',category_id:foreignId});
    expect(result.status).toBe(400);
    expect(result.data.code).toBe('CATEGORY_NOT_FOUND');
    const list = await call('/');
    expect(list.data.items).toHaveLength(0);
  });

  it('возвращает источник и признак редактирования в списке расходов', async () => {
    const id = await create();
    const list = await call('/?kind=expense');
    expect(list.data.items[0]).toMatchObject({id,editable:true,source_type:null,source_id:null});
  });

  it('отклоняет дробные копейки в изменении расхода без движения денег/истории', async () => {
    const id = await create();
    expect((await call('/' + id, 'PATCH', {amount: 0.001})).status).toBe(400);
    expect((await call('/' + id + '/history')).data.items).toHaveLength(1);
    const balance = await pool.query('SELECT current_balance FROM finance.accounts WHERE id=$1',[account]);
    expect(Number(balance.rows[0].current_balance)).toBe(900);
  });

  it('переносит расход между счетами и сериализует конкурентные изменения', async () => {
    const id = await create();
    expect((await call('/' + id, 'PATCH', {account_id:otherAccount,amount:10.01,note:null})).status).toBe(200);
    let balances = await pool.query('SELECT id,current_balance FROM finance.accounts ORDER BY id');
    expect(balances.rows.map((r) => Number(r.current_balance))).toEqual([1000,489.99]);
    const updates = await Promise.all([call('/' + id,'PATCH',{amount:20.02}),call('/' + id,'PATCH',{amount:30.03})]);
    expect(updates.map((r) => r.status)).toEqual([200,200]);
    const op = await pool.query('SELECT amount,balance_delta FROM finance.operations WHERE id=$1',[id]);
    balances = await pool.query('SELECT current_balance FROM finance.accounts WHERE id=$1',[otherAccount]);
    expect(Number(balances.rows[0].current_balance)).toBe(500 - Number(op.rows[0].amount));
    expect(Number(op.rows[0].balance_delta)).toBe(-Number(op.rows[0].amount));
    const history = (await call('/' + id + '/history')).data.items;
    expect(history).toHaveLength(4);
    expect(history[3].before.amount).toBe(history[2].after.amount);
    expect((await call('/' + id,'PATCH',{amount:Number(op.rows[0].amount)})).status).toBe(200);
    expect((await call('/' + id + '/history')).data.items).toHaveLength(4);
  });

  it('не допускает дедлок переноса расхода A→B с переводом B→A', async () => {
    const id = await create();
    const blocker = await pool.connect();
    const requests: Array<Promise<{status: number; data: any}>> = [];
    async function waitForBlocked(count: number) {
      const deadline = Date.now() + 5000;
      while (Date.now() < deadline) {
        const waiting = await pool.query(`SELECT count(*)::int AS count FROM pg_stat_activity
          WHERE datname=current_database() AND pid<>pg_backend_pid()
            AND query LIKE '%finance.%' AND cardinality(pg_blocking_pids(pid))>0`);
        if (waiting.rows[0].count >= count) return;
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      throw new Error('Конкурентные запросы не дошли до блокировки счетов');
    }
    try {
      await blocker.query('BEGIN');
      await blocker.query('SELECT id FROM finance.accounts WHERE id=$1 FOR UPDATE', [account]);
      // Сначала PATCH ждёт A; перевод обязан ждать тот же A, не удерживая B.
      requests.push(call('/' + id, 'PATCH', {account_id: otherAccount}));
      await waitForBlocked(1);
      requests.push(call('/transfer', 'POST', {
        from_account_id: otherAccount, to_account_id: account, amount: 10, op_date: '2026-12-06',
      }));
      await waitForBlocked(2);
      await blocker.query('COMMIT');
      const results = await Promise.all(requests);
      expect(results.map((r) => r.status)).toEqual([200, 201]);
      const balances = await pool.query('SELECT current_balance FROM finance.accounts ORDER BY id');
      expect(balances.rows.map((r) => Number(r.current_balance))).toEqual([1010, 390]);
      expect((await pool.query('SELECT * FROM finance.operations')).rows).toHaveLength(3);
      expect((await pool.query('SELECT * FROM finance.operation_audit')).rows).toHaveLength(4);
      expect((await call('/' + id + '/history')).data.items).toHaveLength(2);
    } finally {
      await blocker.query('ROLLBACK');
      blocker.release();
      // Даже при отказе синхронизации не оставляем запросы перед пересозданием схемы.
      await Promise.allSettled(requests);
    }
  }, 15000);

  it('защищает компанию, роли и справочники; отказ не оставляет аудит или движение', async () => {
    const id = await create();
    expect((await call('/' + id,'PATCH',{amount:2},'foreign')).status).toBe(404);
    expect((await call('/' + id + '/history','GET',undefined,'foreign')).status).toBe(404);
    expect((await call('/history','GET',undefined,'foreign')).data.items).toEqual([]);
    expect((await call('/' + id,'PATCH',{amount:2},'master')).status).toBe(403);
    expect((await call('/' + id,'PATCH',{source_type:'manual'})).status).toBe(400);
    expect((await call('/' + id,'PATCH',{})).status).toBe(400);
    expect((await call('/' + id,'PATCH',{account_id:'90000000-0000-4000-8000-000000000001'})).status).toBe(404);
    expect((await call('/' + id,'PATCH',{counterparty_id:'90000000-0000-4000-8000-000000000001'})).status).toBe(400);
    expect((await call('/' + id + '/history')).data.items).toHaveLength(1);
  });

  it('не позволяет переписать аудит или физически удалить проводку', async () => {
    const id = await create();
    await expect(pool.query('DELETE FROM finance.operation_audit WHERE operation_id=$1',[id])).rejects.toThrow('нельзя');
    await expect(pool.query("UPDATE finance.operation_audit SET actor_user_id=$1 WHERE operation_id=$2",[actor,id])).rejects.toThrow('нельзя');
    await expect(pool.query('DELETE FROM finance.operations WHERE id=$1',[id])).rejects.toThrow('нельзя');
    expect((await call('/' + id + '/history')).data.items).toHaveLength(1);
  });

  it.each([
    'TRUNCATE finance.operation_audit',
    'TRUNCATE finance.operations CASCADE',
    'TRUNCATE finance.accounts CASCADE',
  ])('запрещает очистку истории до удаления строк: %s', async (sql) => {
    const id = await create();
    const before = (await pool.query('SELECT * FROM finance.operation_audit ORDER BY id')).rows;
    await expect(pool.query(sql)).rejects.toThrow('нельзя');
    expect((await pool.query('SELECT * FROM finance.operation_audit ORDER BY id')).rows).toEqual(before);
    expect((await call('/' + id + '/history')).data.items).toHaveLength(1);
    expect((await pool.query('SELECT current_balance FROM finance.accounts WHERE id=$1', [account])).rows[0].current_balance).toBe('900.00');
    const triggers = await pool.query(`SELECT tgtype::int AS type FROM pg_trigger
      WHERE tgrelid='finance.operation_audit'::regclass AND NOT tgisinternal`);
    // 34 = BEFORE + TRUNCATE, без ROW: запрещаем и пустую таблицу, и CASCADE.
    expect(triggers.rows).toContainEqual({type: 34});
  });

  it('не разрешает стирать источник интеграции пустым типом', async () => {
    const id = await create({source_type:''});
    const update = await call('/' + id,'PATCH',{amount:50});
    expect(update.status).toBe(409);
    expect((await call('/' + id,'DELETE')).status).toBe(409);
  });

  it('создаёт расход, редактирует сумму и сохраняет кто/когда/до/после', async () => {
    const id = await create();
    const update = await call('/' + id, 'PATCH', { amount: 125.37, note: 'Уточнение' }, 'editor');
    expect(update.status).toBe(200);
    const balance = await pool.query('SELECT current_balance FROM finance.accounts WHERE id=$1',[account]);
    expect(Number(balance.rows[0].current_balance)).toBe(874.63);
    const history = await call('/' + id + '/history');
    expect(history.status).toBe(200);
    expect(history.data.items).toHaveLength(2);
    expect(history.data.items[0]).toMatchObject({action:'create',actor_user_id:actor,before:null});
    expect(history.data.items[1]).toMatchObject({action:'update',actor_user_id:'10000000-0000-4000-8000-000000000005',
      before:{amount:100,note:'Аренда'},after:{amount:125.37,note:'Уточнение'}});
    expect(Date.parse(history.data.items[1].changed_at)).not.toBeNaN();
  });
});
