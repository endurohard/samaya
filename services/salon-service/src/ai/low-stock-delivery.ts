import { pool } from '../db';
import { tgDispatcher } from './telegram';

const MAX_PER_TICK = 5;
const INTERVAL_MS = 15_000;

type Delivery = {
  token: string;
  chat_id: string;
  product_name: string;
  unit: string;
  stock_qty: string;
  min_stock: string;
};

async function sendClaimed(companyId: string, alertId: string): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SET LOCAL statement_timeout = '5s'; SET LOCAL lock_timeout = '1s'`);
    // До завершения короткого запроса нельзя сменить назначение, чат или токен.
    // Остаток перепроверяем, чтобы не слать уже пополненный товар между проходами склада.
    const { rows: [target] } = await client.query<Delivery>(`SELECT t.token, c.telegram_chat_id::text AS chat_id,
        a.product_name, a.unit, a.stock_qty, a.min_stock
      FROM inventory.low_stock_alerts a
      JOIN inventory.low_stock_config c ON c.company_id = a.company_id AND c.assignment_id = a.assignment_id AND c.user_id = a.user_id
      JOIN users.users u ON u.id = c.user_id AND u.company_id = c.company_id
      JOIN salons.integration_credentials t ON t.company_id = c.company_id AND t.provider = 'telegram'
      JOIN inventory.products p ON p.id = a.product_id AND p.company_id = a.company_id
      WHERE a.company_id = $1 AND a.id = $2 AND a.resolved_at IS NULL AND a.telegram_sent_at IS NULL
        AND c.telegram_chat_id > 0 AND c.telegram_bot_hash = sha256(convert_to(t.token, 'UTF8'))
        AND u.is_active AND u.role IN ('owner','admin','master')
        AND p.is_active AND p.tracking_mode <> 'expense_only' AND p.min_stock > 0
        AND COALESCE((SELECT SUM(l.qty_remaining) FROM inventory.stock_lots l
          WHERE l.company_id = p.company_id AND l.product_id = p.id AND l.qty_remaining > 0), 0) < p.min_stock
      FOR SHARE OF c, u, t, a`, [companyId, alertId]);
    if (target) {
      if (!/^[1-9][0-9]{0,15}$/.test(target.chat_id) || !Number.isSafeInteger(Number(target.chat_id))) {
        throw new Error('Недопустимый идентификатор личного чата');
      }
      const response = await fetch(`https://api.telegram.org/bot${target.token}/sendMessage`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        redirect: 'error',
        body: JSON.stringify({ chat_id: target.chat_id, text: `⚠️ Критический остаток: ${target.product_name.slice(0, 200)}\nОсталось: ${target.stock_qty} ${target.unit.slice(0, 20)}; минимум: ${target.min_stock}.` }),
        signal: AbortSignal.timeout(5_000), dispatcher: tgDispatcher,
      } as RequestInit);
      if (!response.ok || !(await response.json() as { ok?: boolean }).ok) throw new Error('Telegram отклонил сообщение');
      await client.query(`UPDATE inventory.low_stock_alerts SET telegram_sent_at = now() WHERE company_id = $1 AND id = $2`, [companyId, alertId]);
    }
    await client.query('COMMIT');
  } catch {
    await client.query('ROLLBACK');
    // Ответ транспорта может потеряться после принятия сообщения. Не повторяем
    // попытку вслепую: запись в CRM уже сохранена и останется доступна.
    console.warn('[tg] Не удалось подтвердить доставку складского уведомления');
  } finally {
    client.release();
  }
}

export async function deliverLowStockBatch(companyId: string): Promise<void> {
  if (!companyId) return;
  for (let count = 0; count < MAX_PER_TICK; count++) {
    const { rows: [claim] } = await pool.query<{ id: string }>(`UPDATE inventory.low_stock_alerts a SET telegram_attempted_at = now()
      WHERE a.id = (
        SELECT p.id FROM inventory.low_stock_alerts p
        JOIN inventory.low_stock_config c ON c.company_id = p.company_id AND c.assignment_id = p.assignment_id AND c.user_id = p.user_id
        JOIN users.users u ON u.id = c.user_id AND u.company_id = c.company_id
        JOIN salons.integration_credentials t ON t.company_id = c.company_id AND t.provider = 'telegram'
        WHERE p.company_id = $1 AND p.resolved_at IS NULL AND p.telegram_attempted_at IS NULL
          AND c.telegram_chat_id > 0 AND c.telegram_bot_hash = sha256(convert_to(t.token, 'UTF8'))
          AND u.is_active AND u.role IN ('owner','admin','master')
        ORDER BY p.created_at, p.id LIMIT 1 FOR UPDATE OF p SKIP LOCKED
      ) RETURNING a.id`, [companyId]);
    if (!claim) return;
    // Отметка уже зафиксирована, даже если процесс остановится после отправки.
    await sendClaimed(companyId, claim.id);
  }
}

export function startLowStockDelivery(companyId: string): () => Promise<void> {
  let active: Promise<void> | null = null;
  if (!companyId) return async () => {};
  const timer = setInterval(() => {
    if (active) return;
    active = deliverLowStockBatch(companyId)
      .catch(() => { console.warn('[tg] Не удалось обработать очередь складских уведомлений'); })
      .finally(() => { active = null; });
  }, INTERVAL_MS);
  return async () => { clearInterval(timer); await active; };
}
