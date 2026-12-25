import type { Logger } from 'pino';
import { pool } from './db';
import { lockStockProducts } from './stock-episodes';

const BATCH_SIZE = 100;
const INTERVAL_MS = 15_000;

export async function scanLowStockBatch(after: string | null): Promise<string | null> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SET LOCAL statement_timeout = '5s'; SET LOCAL lock_timeout = '1s'`);
    // Без сериализации второй экземпляр мог бы обработать уже устаревший снимок после пополнения.
    const lock = await client.query(`SELECT pg_try_advisory_xact_lock(60491, 1) AS acquired`);
    if (!lock.rows[0].acquired) {
      await client.query('COMMIT');
      return after;
    }
    const { rows } = await client.query<{ id: string }>(`SELECT p.id
      FROM inventory.products p
      WHERE ($1::uuid IS NULL OR p.id > $1)
        AND (EXISTS (SELECT 1 FROM inventory.low_stock_config WHERE user_id IS NOT NULL)
          OR EXISTS (SELECT 1 FROM inventory.low_stock_alerts WHERE resolved_at IS NULL))
        AND (
          (p.is_active AND p.tracking_mode <> 'expense_only' AND p.min_stock > 0 AND EXISTS (
            SELECT 1 FROM inventory.low_stock_config c WHERE c.company_id = p.company_id AND c.user_id IS NOT NULL
          )) OR EXISTS (
            SELECT 1 FROM inventory.low_stock_alerts a
            WHERE a.company_id = p.company_id AND a.product_id = p.id AND a.resolved_at IS NULL
          )
        )
      ORDER BY p.id LIMIT $2`, [after, BATCH_SIZE]);
    const productIds = await lockStockProducts(client, rows.map(({ id }) => id), null);
    // Снимок остатка берётся отдельным запросом ПОСЛЕ блокировок: иначе
    // SELECT, начатый до commit приёмки, может вернуть устаревшие партии.
    if (productIds.length) await client.query(`WITH page AS (
      SELECT p.id, p.company_id, p.name, p.unit, p.min_stock,
        (p.is_active AND p.tracking_mode <> 'expense_only' AND p.min_stock > 0 AND p.min_stock <> 'NaN'::numeric) AS eligible
      FROM inventory.products p WHERE p.id = ANY($1::uuid[])
    ), measured AS MATERIALIZED (
      SELECT p.*, COALESCE(s.stock_qty, 0) AS stock_qty
      FROM page p LEFT JOIN LATERAL (
        SELECT SUM(l.qty_remaining) AS stock_qty FROM inventory.stock_lots l
        WHERE l.company_id = p.company_id AND l.product_id = p.id AND l.qty_remaining > 0
      ) s ON p.eligible
    ), closed AS (
      UPDATE inventory.low_stock_alerts a SET resolved_at = now() FROM measured m
      WHERE a.company_id = m.company_id AND a.product_id = m.id AND a.resolved_at IS NULL
        AND (NOT m.eligible OR m.stock_qty >= m.min_stock OR NOT EXISTS (
          SELECT 1 FROM inventory.low_stock_config c
          JOIN users.users u ON u.id = c.user_id AND u.company_id = c.company_id
          WHERE c.company_id = m.company_id AND c.assignment_id = a.assignment_id
            AND u.is_active AND u.role IN ('owner','admin','master')
        ))
    ) INSERT INTO inventory.low_stock_alerts (company_id, product_id, user_id, assignment_id, product_name, unit, stock_qty, min_stock)
      SELECT m.company_id, m.id, c.user_id, c.assignment_id, m.name, m.unit, m.stock_qty, m.min_stock
      FROM measured m JOIN inventory.low_stock_config c ON c.company_id = m.company_id
      JOIN users.users u ON u.id = c.user_id AND u.company_id = c.company_id
      WHERE m.eligible AND m.stock_qty < m.min_stock AND u.is_active AND u.role IN ('owner','admin','master')
      ON CONFLICT (company_id, product_id, assignment_id) WHERE resolved_at IS NULL DO NOTHING`, [productIds]);
    await client.query('COMMIT');
    return rows.length === BATCH_SIZE ? rows.at(-1)!.id : null;
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}

export function startLowStockWorker(log: Logger): () => Promise<void> {
  let after: string | null = null;
  let active: Promise<void> | null = null;
  const timer = setInterval(() => {
    if (active) return;
    active = scanLowStockBatch(after).then(next => { after = next; })
      .catch(() => { log.warn('Не удалось проверить критические остатки'); })
      .finally(() => { active = null; });
  }, INTERVAL_MS);
  return async () => { clearInterval(timer); await active; };
}
