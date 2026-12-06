import { Router } from 'express';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { isoDate } from '../validators';
import { pool } from '../db';
import { authenticate, requireRole, HttpError } from '../middleware';
import { insertOpAndUpdateBalance } from '../operations.service';

const router = Router();
router.use(authenticate);

// ===== List with filters =====
const listSchema = z.object({
  from: isoDate().optional(),
  to: isoDate().optional(),
  account_id: z.string().uuid().optional(),
  category_id: z.string().uuid().optional(),
  counterparty_id: z.string().uuid().optional(),
  kind: z.enum(['income', 'expense', 'transfer_out', 'transfer_in', 'adjust']).optional(),
  // Вид расчёта: cash = наличный счёт (type='cash'), cashless = безналичный (остальные типы)
  payment_method: z.enum(['cash', 'cashless']).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(200),
});

router.get('/', async (req, res, next) => {
  try {
    const q = listSchema.parse(req.query);
    const params: unknown[] = [req.auth!.company_id];
    let where = `o.company_id = $1 AND o.is_deleted = FALSE`;
    if (q.from) {
      params.push(q.from);
      where += ` AND o.op_date >= $${params.length}`;
    }
    if (q.to) {
      params.push(q.to);
      where += ` AND o.op_date <= $${params.length}`;
    }
    if (q.account_id) {
      params.push(q.account_id);
      where += ` AND o.account_id = $${params.length}`;
    }
    if (q.category_id) {
      params.push(q.category_id);
      where += ` AND o.category_id = $${params.length}`;
    }
    if (q.counterparty_id) {
      params.push(q.counterparty_id);
      where += ` AND o.counterparty_id = $${params.length}`;
    }
    if (q.kind) {
      params.push(q.kind);
      where += ` AND o.kind = $${params.length}`;
    }
    if (q.payment_method === 'cash') {
      where += ` AND a.type = 'cash'`;
    } else if (q.payment_method === 'cashless') {
      where += ` AND a.type <> 'cash'`;
    }
    params.push(q.limit);
    const { rows } = await pool.query(
      `SELECT o.id, o.account_id, a.name AS account_name, a.type AS account_type,
              o.kind, o.category_id, c.name AS category_name,
              o.counterparty_id, cp.name AS counterparty_name,
              o.amount::float8 AS amount,
              o.op_date, o.note, o.transfer_group_id,
              o.created_by_user_id, o.created_at, o.source_type, o.source_id,
              (o.kind = 'expense' AND o.source_type IS NULL AND o.source_id IS NULL
                AND o.transfer_group_id IS NULL) AS editable
       FROM finance.operations o
       LEFT JOIN finance.accounts a ON a.id = o.account_id
       LEFT JOIN finance.cashflow_categories c ON c.id = o.category_id
       LEFT JOIN finance.counterparties cp ON cp.id = o.counterparty_id
       WHERE ${where}
       ORDER BY o.op_date DESC, o.created_at DESC
       LIMIT $${params.length}`,
      params,
    );
    return res.json({ items: rows });
  } catch (e) { return next(e); }
});

// ===== POST /income =====
const incomeSchema = z.object({
  account_id: z.string().uuid(),
  amount: z.number().positive(),
  op_date: isoDate(),
  category_id: z.string().uuid().optional(),
  counterparty_id: z.string().uuid().optional(),
  note: z.string().max(500).optional(),
});

// master тоже может проводить приход: оформление продажи в кассу делает тот,
// кто принял оплату, а это в клинике и врач.
router.post('/income', requireRole(['owner', 'admin', 'master']), async (req, res, next) => {
  const client = await pool.connect();
  try {
    const input = incomeWithSourceSchema.parse(req.body);
    await client.query('BEGIN');
    const { id } = await insertOpAndUpdateBalance(client, {
      companyId: req.auth!.company_id,
      accountId: input.account_id,
      kind: 'income',
      amount: input.amount,
      opDate: input.op_date,
      categoryId: input.category_id ?? null,
      counterpartyId: input.counterparty_id ?? null,
      note: input.note ?? null,
      transferGroupId: null,
      createdByUserId: req.auth!.sub,
      sourceType: input.source_type ?? null,
      sourceId: input.source_id ?? null,
    });
    await client.query('COMMIT');
    return res.status(201).json({ id });
  } catch (e) {
    await client.query('ROLLBACK');
    return next(e);
  } finally {
    client.release();
  }
});

const incomeWithSourceSchema = incomeSchema.extend({
  // Идемпотентный ключ источника (booking_sale и т.п.) — повтор не задвоит приход.
  source_type: z.string().max(50).optional(),
  source_id: z.string().uuid().optional(),
});

// ===== POST /expense =====
const expenseAmount = z.number().finite().positive().max(999999999999.99).multipleOf(0.01);
const expenseSchema = incomeSchema.extend({
  amount: expenseAmount,
  // Идемпотентный ключ внешнего источника (напр. { source_type:'salary_payout', source_id:<uuid> }).
  source_type: z.string().max(50).optional(),
  source_id: z.string().uuid().optional(),
});

router.post('/expense', requireRole(['owner', 'admin']), async (req, res, next) => {
  const client = await pool.connect();
  try {
    const input = expenseSchema.parse(req.body);
    await client.query('BEGIN');
    await validateExpenseReferences(client, req.auth!.company_id, input.account_id, input);
    const { id } = await insertOpAndUpdateBalance(client, {
      companyId: req.auth!.company_id,
      accountId: input.account_id,
      kind: 'expense',
      amount: input.amount,
      opDate: input.op_date,
      categoryId: input.category_id ?? null,
      counterpartyId: input.counterparty_id ?? null,
      note: input.note ?? null,
      transferGroupId: null,
      createdByUserId: req.auth!.sub,
      sourceType: input.source_type ?? null,
      sourceId: input.source_id ?? null,
    });
    await client.query('COMMIT');
    return res.status(201).json({ id });
  } catch (e) {
    await client.query('ROLLBACK');
    return next(e);
  } finally {
    client.release();
  }
});

// ===== POST /transfer =====
const transferSchema = z.object({
  from_account_id: z.string().uuid(),
  to_account_id: z.string().uuid(),
  amount: z.number().positive(),
  op_date: isoDate(),
  note: z.string().max(500).optional(),
}).refine((d) => d.from_account_id !== d.to_account_id, {
  message: 'from_account_id and to_account_id must differ',
});

router.post('/transfer', requireRole(['owner', 'admin']), async (req, res, next) => {
  const client = await pool.connect();
  try {
    const input = transferSchema.parse(req.body);
    await client.query('BEGIN');
    // Как и PATCH расхода, берём оба счёта по id ДО INSERT: внешний ключ
    // проводки тоже блокирует счёт и иначе создаёт цикл A→B / B→A.
    const accounts = await client.query(
      `SELECT id FROM finance.accounts WHERE company_id=$1 AND id=ANY($2::uuid[]) ORDER BY id FOR UPDATE`,
      [req.auth!.company_id, [input.from_account_id, input.to_account_id]]);
    if (accounts.rows.length !== 2) throw new HttpError(404, 'Счёт компании не найден', 'ACCOUNT_NOT_FOUND');
    const groupRes = await client.query(`SELECT uuid_generate_v4() AS id`);
    const transferGroupId: string = groupRes.rows[0].id;

    const out = await insertOpAndUpdateBalance(client, {
      companyId: req.auth!.company_id,
      accountId: input.from_account_id,
      kind: 'transfer_out',
      amount: input.amount,
      opDate: input.op_date,
      categoryId: null,
      counterpartyId: null,
      note: input.note ?? null,
      transferGroupId,
      createdByUserId: req.auth!.sub,
    });
    const inOp = await insertOpAndUpdateBalance(client, {
      companyId: req.auth!.company_id,
      accountId: input.to_account_id,
      kind: 'transfer_in',
      amount: input.amount,
      opDate: input.op_date,
      categoryId: null,
      counterpartyId: null,
      note: input.note ?? null,
      transferGroupId,
      createdByUserId: req.auth!.sub,
    });
    await client.query('COMMIT');
    return res.status(201).json({
      transfer_group_id: transferGroupId,
      out_id: out.id,
      in_id: inOp.id,
    });
  } catch (e) {
    await client.query('ROLLBACK');
    return next(e);
  } finally {
    client.release();
  }
});

// ===== POST /adjust =====
// Корректировка остатка: пользователь задаёт целевой баланс, мы пишем разницу.
const adjustSchema = z.object({
  account_id: z.string().uuid(),
  new_balance: z.number().finite(),
  op_date: isoDate(),
  note: z.string().max(500).optional(),
});

router.post('/adjust', requireRole(['owner', 'admin']), async (req, res, next) => {
  const client = await pool.connect();
  try {
    const input = adjustSchema.parse(req.body);
    await client.query('BEGIN');
    const cur = await client.query(
      `SELECT current_balance::float8 AS bal FROM finance.accounts
       WHERE id = $1 AND company_id = $2 FOR UPDATE`,
      [input.account_id, req.auth!.company_id],
    );
    if (!cur.rows[0]) throw new HttpError(404, 'account not found');
    const delta = input.new_balance - Number(cur.rows[0].bal);
    if (delta === 0) {
      await client.query('ROLLBACK');
      return res.status(200).json({ ok: true, no_change: true });
    }
    const { id } = await insertOpAndUpdateBalance(client, {
      companyId: req.auth!.company_id,
      accountId: input.account_id,
      kind: 'adjust',
      amount: delta,
      opDate: input.op_date,
      categoryId: null,
      counterpartyId: null,
      note: input.note ?? `Корректировка остатка → ${input.new_balance.toFixed(2)}`,
      transferGroupId: null,
      createdByUserId: req.auth!.sub,
    });
    await client.query('COMMIT');
    return res.status(201).json({ id, delta });
  } catch (e) {
    await client.query('ROLLBACK');
    return next(e);
  } finally {
    client.release();
  }
});

async function validateExpenseReferences(client: PoolClient, companyId: string, accountId: string,
  input: { category_id?: string | null; counterparty_id?: string | null }) {
  const account = await client.query(
    `SELECT id FROM finance.accounts WHERE id=$1 AND company_id=$2 AND is_active=TRUE`, [accountId, companyId]);
  if (!account.rows[0]) throw new HttpError(404, 'Выберите действующий счёт компании', 'ACCOUNT_NOT_FOUND');
  if (input.category_id) {
    const category = await client.query(
      `SELECT id FROM finance.cashflow_categories WHERE id=$1 AND company_id=$2 AND kind='expense' AND is_active=TRUE`,
      [input.category_id, companyId]);
    if (!category.rows[0]) throw new HttpError(400, 'Выберите статью расхода компании', 'CATEGORY_NOT_FOUND');
  }
  if (input.counterparty_id) {
    const counterparty = await client.query(
      `SELECT id FROM finance.counterparties WHERE id=$1 AND company_id=$2 AND is_active=TRUE`,
      [input.counterparty_id, companyId]);
    if (!counterparty.rows[0]) throw new HttpError(400, 'Выберите контрагента компании', 'COUNTERPARTY_NOT_FOUND');
  }
}

// ===== Редактирование ручного расхода =====
const expensePatchSchema = incomeSchema.partial().extend({
  amount: expenseAmount.optional(),
  category_id: z.string().uuid().nullish(),
  counterparty_id: z.string().uuid().nullish(),
  note: z.string().max(500).nullish(),
}).strict().refine((input) => Object.keys(input).length > 0, { message: 'Укажите изменения расхода' });

router.patch('/:id', requireRole(['owner', 'admin']), async (req, res, next) => {
  const client = await pool.connect();
  try {
    const id = z.string().uuid().parse(req.params.id);
    const input = expensePatchSchema.parse(req.body);
    const companyId = req.auth!.company_id;
    await client.query('BEGIN');
    const { rows } = await client.query(
      `SELECT * FROM finance.operations WHERE id=$1 AND company_id=$2 FOR UPDATE`, [id, companyId]);
    const op = rows[0];
    if (!op) throw new HttpError(404, 'Расход не найден', 'OPERATION_NOT_FOUND');
    if (op.is_deleted) throw new HttpError(410, 'Расход уже удалён', 'OPERATION_DELETED');
    if (op.kind !== 'expense' || op.source_type !== null || op.source_id !== null || op.transfer_group_id !== null) {
      throw new HttpError(409, 'Изменять можно только ручной расход. Для продажи используйте отмену с возвратом', 'OPERATION_NOT_EDITABLE');
    }
    const accountId = input.account_id ?? op.account_id;
    await validateExpenseReferences(client, companyId, accountId, input);
    await client.query(`SELECT set_config('finance.actor_user_id', $1, TRUE)`, [req.auth!.sub]);
    // NUMERIC считает в копейках без накопления ошибок двоичной арифметики JS.
    // Порядок блокировок счетов одинаков для конкурентных переносов расхода.
    await client.query(`SELECT id FROM finance.accounts WHERE company_id=$1 AND id=ANY($2::uuid[]) ORDER BY id FOR UPDATE`,
      [companyId, [op.account_id, accountId]]);
    const amount = input.amount ?? op.amount;
    await client.query(
      `UPDATE finance.accounts SET current_balance=current_balance
         - CASE WHEN id=$2 THEN $4::numeric ELSE 0 END
         - CASE WHEN id=$3 THEN $5::numeric ELSE 0 END
       WHERE company_id=$1 AND id=ANY($6::uuid[])`,
      [companyId, op.account_id, accountId, op.balance_delta ?? -Number(op.amount), amount, [op.account_id, accountId]]);
    await client.query(
      `UPDATE finance.operations SET account_id=$3, amount=$4::numeric, balance_delta=-$4::numeric,
        op_date=$5, category_id=$6, counterparty_id=$7, note=$8 WHERE id=$1 AND company_id=$2`,
      [id, companyId, accountId, amount, input.op_date ?? op.op_date,
       input.category_id === undefined ? op.category_id : input.category_id,
       input.counterparty_id === undefined ? op.counterparty_id : input.counterparty_id,
       input.note === undefined ? op.note : input.note]);
    await client.query('COMMIT');
    return res.json({ id });
  } catch (e) {
    await client.query('ROLLBACK');
    return next(e);
  } finally { client.release(); }
});

const historySchema = z.object({
  from: isoDate().optional(),
  to: isoDate().optional(),
  kind: z.enum(['income', 'expense', 'transfer_out', 'transfer_in', 'adjust']).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(200),
  offset: z.coerce.number().int().min(0).default(0),
}).refine((q) => !q.from || !q.to || q.from <= q.to, { message: 'Начало периода позже окончания' });

// История — отдельный отчёт: её суммы не участвуют повторно в финансовых итогах.
router.get('/history', async (req, res, next) => {
  try {
    const q = historySchema.parse(req.query);
    const { rows } = await pool.query(
      `SELECT id, operation_id, action, actor_user_id, changed_at, before, after
       FROM finance.operation_audit WHERE company_id=$1
         AND ($4::text IS NULL OR after->>'kind'=$4::text)
         AND ((($2::date IS NULL OR (before->>'op_date')::date >= $2::date)
                AND ($3::date IS NULL OR (before->>'op_date')::date <= $3::date))
           OR (($2::date IS NULL OR (after->>'op_date')::date >= $2::date)
                AND ($3::date IS NULL OR (after->>'op_date')::date <= $3::date)))
       ORDER BY id DESC LIMIT $5 OFFSET $6`,
      [req.auth!.company_id, q.from ?? null, q.to ?? null, q.kind ?? null, q.limit + 1, q.offset]);
    return res.json({ items: rows.slice(0, q.limit), has_more: rows.length > q.limit });
  } catch (e) { return next(e); }
});

router.get('/:id/history', async (req, res, next) => {
  try {
    const id = z.string().uuid().parse(req.params.id);
    const exists = await pool.query(`SELECT id FROM finance.operations WHERE id=$1 AND company_id=$2`,
      [id, req.auth!.company_id]);
    if (!exists.rows[0]) throw new HttpError(404, 'Операция не найдена', 'OPERATION_NOT_FOUND');
    const { rows } = await pool.query(`SELECT id, operation_id, action, actor_user_id, changed_at, before, after
      FROM finance.operation_audit WHERE company_id=$1 AND operation_id=$2 ORDER BY id`,
      [req.auth!.company_id, id]);
    return res.json({ items: rows });
  } catch (e) { return next(e); }
});

// ===== DELETE /:id =====
router.delete('/:id', requireRole(['owner', 'admin']), async (req, res, next) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Загружаем операцию + связанные (для transfer удаляем парную) под блокировкой,
    // чтобы два конкурентных DELETE не сделали двойной реверс баланса.
    const { rows: ops } = await client.query(
      `SELECT id, account_id, kind, amount::float8 AS amount,
              balance_delta::float8 AS balance_delta, transfer_group_id, is_deleted, source_type, source_id
       FROM finance.operations
       WHERE company_id = $1 AND id = $2
       FOR UPDATE`,
      [req.auth!.company_id, req.params.id],
    );
    if (!ops[0]) throw new HttpError(404, 'operation not found');
    if (ops[0].is_deleted) throw new HttpError(410, 'already deleted');

    const target = ops[0];
    if (target.source_type !== null || target.source_id !== null) {
      throw new HttpError(409, 'Интеграционную проводку нельзя удалить вручную. Используйте отмену исходной операции', 'OPERATION_NOT_EDITABLE');
    }
    let toDelete: typeof ops = [target];
    if (target.transfer_group_id) {
      const { rows: pair } = await client.query(
        `SELECT id, account_id, kind, amount::float8 AS amount,
                balance_delta::float8 AS balance_delta, transfer_group_id, is_deleted, source_type, source_id
         FROM finance.operations
         WHERE company_id = $1 AND transfer_group_id = $2 AND is_deleted = FALSE
         FOR UPDATE`,
        [req.auth!.company_id, target.transfer_group_id],
      );
      toDelete = pair;
    }
    await client.query(`SELECT set_config('finance.actor_user_id', $1, TRUE)`, [req.auth!.sub]);
    for (const op of toDelete) {
      // Reverse balance. Предпочитаем знаковую balance_delta (корректно для adjust);
      // для legacy-строк без неё — старая ветка по kind.
      let delta: number;
      if (op.balance_delta !== null && op.balance_delta !== undefined) {
        delta = -op.balance_delta;
      } else if (op.kind === 'income' || op.kind === 'transfer_in') {
        delta = -op.amount;
      } else if (op.kind === 'expense' || op.kind === 'transfer_out') {
        delta = op.amount;
      } else {
        delta = -op.amount; // adjust legacy — знак неизвестен, поведение как раньше
      }
      // Атомарный guard: помечаем удалённой только если ещё не удалена; если строку
      // уже забрал конкурентный DELETE — реверс не применяем.
      const del = await client.query(
        `UPDATE finance.operations SET is_deleted = TRUE, deleted_at = NOW()
         WHERE id = $1 AND is_deleted = FALSE`,
        [op.id],
      );
      if (del.rowCount !== 1) continue;
      await client.query(
        `UPDATE finance.accounts SET current_balance = current_balance + $1
         WHERE id = $2 AND company_id = $3`,
        [delta, op.account_id, req.auth!.company_id],
      );
    }
    await client.query('COMMIT');
    return res.json({ ok: true, deleted_count: toDelete.length });
  } catch (e) {
    await client.query('ROLLBACK');
    return next(e);
  } finally {
    client.release();
  }
});

export default router;
