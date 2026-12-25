import { createHash, randomBytes } from 'node:crypto';
import { Router } from 'express';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { config } from '../config';
import { pool } from '../db';
import { authenticate, HttpError, requirePermission, requireRole } from '../middleware';

const router = Router();
const uuid = z.string().uuid();
const assignment = z.object({ user_id: uuid.nullable(), expected_assignment_id: uuid.nullable() }).strict();
const linkInput = z.object({
  telegram_user_id: z.string().regex(/^[1-9][0-9]{0,15}$/).refine(value =>
    Number.isSafeInteger(Number(value)) && String(Number(value)) === value),
}).strict();
const adminOnly = requireRole(['owner', 'admin']);
const employee = `u.is_active AND u.role IN ('owner','admin','master')`;
// Только бот из существующего polling обслуживает привязку. Хеш привязывает чат к этому токену, не выдавая токен из API.
const connection = `COALESCE(c.telegram_bot_hash = sha256(convert_to(t.token, 'UTF8')), false)`;
const credentials = `LEFT JOIN salons.integration_credentials t
  ON t.company_id = c.company_id AND t.provider = 'telegram'`;

router.use(authenticate, (req, res, next) => {
  if (!uuid.safeParse(req.auth!.company_id).success || !uuid.safeParse(req.auth!.sub).success) {
    return res.status(401).json({ error: 'invalid token' });
  }
  res.set('Cache-Control', 'no-store');
  next();
});

async function checkAdmin(companyId: string, userId: string, role: string, db: Pool | PoolClient = pool) {
  const r = await db.query(`SELECT 1 FROM users.users u
    WHERE u.company_id = $1 AND u.id = $2 AND u.role = $3 AND u.is_active
    ${db === pool ? '' : 'FOR SHARE'}`, [companyId, userId, role]);
  if (!r.rowCount) throw new HttpError(403, 'Управлять уведомлениями может действующий владелец или администратор');
}

async function configResponse(companyId: string, db: Pool | PoolClient = pool) {
  const { rows } = await db.query(`WITH options AS (
    SELECT u.id, COALESCE(NULLIF(btrim(u.full_name), ''), u.email::text, u.phone) AS name
    FROM users.users u WHERE u.company_id = $1 AND ${employee}
  ), current_assignment AS (
    SELECT assigned.id AS user_id, c.assignment_id, (o.id IS NOT NULL AND $1::uuid = $2::uuid AND ${connection}) AS telegram_connected
    FROM inventory.low_stock_config c
    LEFT JOIN users.users assigned ON assigned.id = c.user_id AND assigned.company_id = c.company_id
    LEFT JOIN options o ON o.id = c.user_id
    ${credentials} WHERE c.company_id = $1
  ) SELECT (SELECT user_id FROM current_assignment) AS user_id,
    (SELECT assignment_id FROM current_assignment) AS assignment_id,
    COALESCE((SELECT json_agg(o ORDER BY o.name, o.id) FROM options o), '[]'::json) AS employee_options,
    COALESCE((SELECT telegram_connected FROM current_assignment), false) AS telegram_connected`,
  [companyId, config.DEFAULT_COMPANY_ID ?? null]);
  return rows[0];
}

router.get('/config', adminOnly, requirePermission('inventory.view'), async (req, res, next) => {
  try {
    const { company_id, sub, role } = req.auth!;
    await checkAdmin(company_id, sub, role);
    res.json(await configResponse(company_id));
  } catch (e) { next(e); }
});

router.put('/config', adminOnly, requirePermission('inventory.manage'), async (req, res, next) => {
  let client: PoolClient | undefined;
  try {
    const { company_id, sub, role } = req.auth!;
    client = await pool.connect();
    await client.query('BEGIN');
    await checkAdmin(company_id, sub, role, client);
    const { user_id, expected_assignment_id } = assignment.parse(req.body);
    // NULL ожидает отсутствие строки; снятое назначение остаётся строкой с новой версией.
    // UPDATE сверяет версию под блокировкой; повтор не сбрасывает привязку и не перезаписывает другого сотрудника.
    const { rows } = await client.query(`WITH recipient AS (
      SELECT u.id FROM users.users u WHERE u.company_id = $1 AND u.id = $2 AND ${employee} FOR SHARE
    ), requested AS (
      SELECT $1::uuid AS company_id, $2::uuid AS user_id, $3::uuid AS expected,
        ($2::uuid IS NULL OR EXISTS (SELECT 1 FROM recipient)) AS allowed
    ), added AS (
      INSERT INTO inventory.low_stock_config (company_id, user_id)
      SELECT company_id, user_id FROM requested WHERE expected IS NULL AND allowed
      ON CONFLICT (company_id) DO NOTHING RETURNING company_id
    ), updated AS (
      UPDATE inventory.low_stock_config c SET user_id = r.user_id,
        assignment_id = CASE WHEN c.user_id IS DISTINCT FROM r.user_id THEN uuid_generate_v4() ELSE c.assignment_id END,
        telegram_chat_id = CASE WHEN c.user_id IS NOT DISTINCT FROM r.user_id THEN c.telegram_chat_id END,
        telegram_bot_hash = CASE WHEN c.user_id IS NOT DISTINCT FROM r.user_id THEN c.telegram_bot_hash END,
        link_hash = CASE WHEN c.user_id IS NOT DISTINCT FROM r.user_id THEN c.link_hash END,
        link_bot_hash = CASE WHEN c.user_id IS NOT DISTINCT FROM r.user_id THEN c.link_bot_hash END,
        link_expires_at = CASE WHEN c.user_id IS NOT DISTINCT FROM r.user_id THEN c.link_expires_at END,
        link_chat_id = CASE WHEN c.user_id IS NOT DISTINCT FROM r.user_id THEN c.link_chat_id END
      FROM requested r WHERE c.company_id = r.company_id AND c.assignment_id = r.expected AND r.allowed
      RETURNING c.company_id
    ) SELECT allowed, (EXISTS (SELECT 1 FROM added) OR EXISTS (SELECT 1 FROM updated)) AS saved
      FROM requested`, [company_id, user_id, expected_assignment_id]);
    if (!rows[0].allowed) {
      throw new HttpError(400, 'Выберите действующего сотрудника своей организации', 'INVALID_EMPLOYEE');
    }
    if (!rows[0].saved) {
      throw new HttpError(409, 'Назначение изменилось. Проверьте нового ответственного перед сохранением.', 'ASSIGNMENT_CHANGED');
    }
    const data = await configResponse(company_id, client);
    await client.query('COMMIT');
    res.json(data);
  } catch (e) {
    if (client) await client.query('ROLLBACK');
    next(e);
  } finally { client?.release(); }
});

router.get('/mine', async (req, res, next) => {
  try {
    const { company_id, sub, role } = req.auth!;
    const { rows } = await pool.query(`WITH own AS (
      SELECT c.user_id, c.assignment_id, ($1::uuid = $3::uuid AND ${connection}) AS telegram_connected
      FROM inventory.low_stock_config c
      JOIN users.users u ON u.id = c.user_id AND u.company_id = c.company_id
      ${credentials}
      WHERE c.company_id = $1 AND u.id = $2 AND ${employee} AND u.role = $4
    ), inbox AS (
      SELECT a.id, a.product_name, a.unit, a.stock_qty::float8 AS stock_qty, a.min_stock::float8 AS min_stock, a.created_at
      FROM inventory.low_stock_alerts a JOIN own o ON o.user_id = a.user_id AND o.assignment_id = a.assignment_id
      WHERE a.company_id = $1 AND a.resolved_at IS NULL ORDER BY a.created_at DESC, a.id DESC LIMIT 100
    ) SELECT EXISTS (SELECT 1 FROM own) AS assigned,
      COALESCE((SELECT telegram_connected FROM own), false) AS telegram_connected,
      COALESCE((SELECT json_agg(i ORDER BY i.created_at DESC, i.id DESC) FROM inbox i), '[]'::json) AS items`,
    [company_id, sub, config.DEFAULT_COMPANY_ID ?? null, role]);
    res.json(rows[0]);
  } catch (e) { next(e); }
});

router.post('/link', async (req, res, next) => {
  try {
    const { company_id, sub, role } = req.auth!;
    const { telegram_user_id } = linkInput.parse(req.body);
    const code = randomBytes(16).toString('hex');
    const hash = createHash('sha256').update(code).digest();
    const { rows } = await pool.query(`WITH own AS (
      SELECT c.company_id, c.assignment_id FROM inventory.low_stock_config c JOIN users.users u
        ON u.id = c.user_id AND u.company_id = c.company_id
      WHERE c.company_id = $1 AND u.id = $2 AND ${employee} AND u.role = $4
    ), issued AS (
      UPDATE inventory.low_stock_config c SET link_hash = $5, link_bot_hash = sha256(convert_to(t.token, 'UTF8')),
        link_expires_at = clock_timestamp() + interval '10 minutes', link_chat_id = $6::bigint
      FROM own o, salons.integration_credentials t
      WHERE c.company_id = o.company_id AND c.assignment_id = o.assignment_id AND c.company_id = $3::uuid
        AND t.company_id = c.company_id AND t.provider = 'telegram' AND NULLIF(btrim(t.token), '') IS NOT NULL
      RETURNING c.company_id
    ) SELECT EXISTS (SELECT 1 FROM own) AS assigned, EXISTS (SELECT 1 FROM issued) AS issued`,
    [company_id, sub, config.DEFAULT_COMPANY_ID ?? null, role, hash, telegram_user_id]);
    if (!rows[0].assigned) throw new HttpError(403, 'Привязка доступна только назначенному сотруднику', 'NOT_ASSIGNED');
    if (!rows[0].issued) throw new HttpError(409, 'Бот Telegram для склада не настроен или назначение изменилось', 'TELEGRAM_UNAVAILABLE');
    res.json({ command: `/warehouse_link ${code}` });
  } catch (e) { next(e); }
});

export default router;
