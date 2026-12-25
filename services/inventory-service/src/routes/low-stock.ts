import { createHash, randomBytes } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { config } from '../config';
import { pool } from '../db';
import { authenticate, HttpError, requirePermission, requireRole } from '../middleware';

const router = Router();
const uuid = z.string().uuid();
const assignment = z.object({ user_id: uuid.nullable() }).strict();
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

async function checkAdmin(companyId: string, userId: string, role: string) {
  const r = await pool.query(`SELECT 1 FROM users.users u
    WHERE u.company_id = $1 AND u.id = $2 AND u.role = $3 AND u.is_active`, [companyId, userId, role]);
  if (!r.rowCount) throw new HttpError(403, 'Управлять уведомлениями может действующий владелец или администратор');
}

async function configResponse(companyId: string) {
  const { rows } = await pool.query(`WITH options AS (
    SELECT u.id, COALESCE(NULLIF(btrim(u.full_name), ''), u.email::text, u.phone) AS name
    FROM users.users u WHERE u.company_id = $1 AND ${employee}
  ), current_assignment AS (
    SELECT c.user_id, ($1::uuid = $2::uuid AND ${connection}) AS telegram_connected
    FROM inventory.low_stock_config c JOIN options o ON o.id = c.user_id
    ${credentials} WHERE c.company_id = $1
  ) SELECT (SELECT user_id FROM current_assignment) AS user_id,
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
  try {
    const { company_id, sub, role } = req.auth!;
    await checkAdmin(company_id, sub, role);
    const { user_id } = assignment.parse(req.body);
    const { rows } = await pool.query(`WITH recipient AS (
      SELECT u.id FROM users.users u WHERE u.company_id = $1 AND u.id = $2 AND ${employee}
    ), saved AS (
      INSERT INTO inventory.low_stock_config AS c (company_id, user_id)
      SELECT $1::uuid, $2::uuid WHERE $2::uuid IS NULL OR EXISTS (SELECT 1 FROM recipient)
      ON CONFLICT (company_id) DO UPDATE SET user_id = EXCLUDED.user_id, assignment_id = uuid_generate_v4(),
        telegram_chat_id = NULL, telegram_bot_hash = NULL, link_hash = NULL, link_bot_hash = NULL, link_expires_at = NULL
      WHERE c.user_id IS DISTINCT FROM EXCLUDED.user_id
    ) SELECT $2::uuid IS NULL OR EXISTS (SELECT 1 FROM recipient) AS allowed`, [company_id, user_id]);
    if (!rows[0].allowed) {
      throw new HttpError(400, 'Выберите действующего сотрудника своей организации', 'INVALID_EMPLOYEE');
    }
    res.json(await configResponse(company_id));
  } catch (e) { next(e); }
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
    const code = randomBytes(16).toString('hex');
    const hash = createHash('sha256').update(code).digest();
    const { rows } = await pool.query(`WITH own AS (
      SELECT c.company_id, c.assignment_id FROM inventory.low_stock_config c JOIN users.users u
        ON u.id = c.user_id AND u.company_id = c.company_id
      WHERE c.company_id = $1 AND u.id = $2 AND ${employee} AND u.role = $4
    ), issued AS (
      UPDATE inventory.low_stock_config c SET link_hash = $5, link_bot_hash = sha256(convert_to(t.token, 'UTF8')),
        link_expires_at = clock_timestamp() + interval '10 minutes'
      FROM own o, salons.integration_credentials t
      WHERE c.company_id = o.company_id AND c.assignment_id = o.assignment_id AND c.company_id = $3::uuid
        AND t.company_id = c.company_id AND t.provider = 'telegram' AND NULLIF(btrim(t.token), '') IS NOT NULL
      RETURNING c.company_id
    ) SELECT EXISTS (SELECT 1 FROM own) AS assigned, EXISTS (SELECT 1 FROM issued) AS issued`,
    [company_id, sub, config.DEFAULT_COMPANY_ID ?? null, role, hash]);
    if (!rows[0].assigned) throw new HttpError(403, 'Привязка доступна только назначенному сотруднику', 'NOT_ASSIGNED');
    if (!rows[0].issued) throw new HttpError(409, 'Бот Telegram для склада не настроен или назначение изменилось', 'TELEGRAM_UNAVAILABLE');
    res.json({ command: `/warehouse_link ${code}` });
  } catch (e) { next(e); }
});

export default router;
