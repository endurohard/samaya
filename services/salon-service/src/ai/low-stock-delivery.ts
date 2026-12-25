import { Pool } from 'pg';
import { config } from '../config';
import { tgDispatcher } from './telegram';

const MAX_PER_TICK = 5;
const INTERVAL_MS = 15_000;

// Для фиксации попытки нужна отдельная сессия: до конца HTTP держим блокировки
// назначения, сотрудника и токена. Общий пул не должен задержать второй checkout.
const deliveryPool = new Pool({
  connectionString: config.DATABASE_URL,
  max: 2,
  connectionTimeoutMillis: 1_000,
  allowExitOnIdle: true,
});
deliveryPool.on('error', () => { console.warn('[tg] Ошибка подключения очереди складских уведомлений'); });

const preflightLimits = `SET LOCAL statement_timeout = '2s'; SET LOCAL lock_timeout = '500ms';
  SET LOCAL idle_in_transaction_session_timeout = '15s'`;

type Delivery = {
  id: string;
  token: string;
  chat_id: string;
  product_name: string;
  unit: string;
  stock_qty: string;
  min_stock: string;
};

async function persistAttempt(companyId: string, alertId: string): Promise<boolean> {
  const client = await deliveryPool.connect();
  let discard = false;
  try {
    await client.query('BEGIN');
    await client.query(`${preflightLimits}; SET LOCAL synchronous_commit = on`);
    // Если сканер держит строку или уже закрыл дефицит, попытки пока нет.
    const { rowCount } = await client.query(`WITH ready AS (
        SELECT id FROM inventory.low_stock_alerts
        WHERE company_id = $1 AND id = $2 AND resolved_at IS NULL AND telegram_attempted_at IS NULL
        FOR UPDATE SKIP LOCKED
      ) UPDATE inventory.low_stock_alerts a SET telegram_attempted_at = clock_timestamp()
      FROM ready WHERE a.id = ready.id`, [companyId, alertId]);
    await client.query('COMMIT');
    return rowCount === 1;
  } catch (e) {
    // При неопределённом результате COMMIT запрос к Telegram не выполняем.
    discard = true;
    throw e;
  } finally {
    client.release(discard);
  }
}

async function tryNext(companyId: string, scanned: string[]): Promise<boolean> {
  const client = await deliveryPool.connect();
  const ownership = new AbortController();
  const loseOwnership = () => ownership.abort();
  client.on('error', loseOwnership);
  let discard = false;
  let attempted = false;
  try {
    await client.query('BEGIN');
    await client.query(preflightLimits);
    const { rows: [target] } = await client.query<Delivery>(`SELECT a.id, t.token, c.telegram_chat_id::text AS chat_id,
        a.product_name, a.unit, a.stock_qty, a.min_stock
      FROM inventory.low_stock_alerts a
      JOIN inventory.low_stock_config c ON c.company_id = a.company_id AND c.assignment_id = a.assignment_id AND c.user_id = a.user_id
      JOIN users.users u ON u.id = c.user_id AND u.company_id = c.company_id
      JOIN salons.integration_credentials t ON t.company_id = c.company_id AND t.provider = 'telegram'
      JOIN inventory.products p ON p.id = a.product_id AND p.company_id = a.company_id
      WHERE a.company_id = $1 AND NOT (a.id = ANY($2::uuid[])) AND a.resolved_at IS NULL AND a.telegram_attempted_at IS NULL
        AND c.telegram_chat_id BETWEEN 1 AND 9007199254740991 AND NULLIF(btrim(t.token), '') IS NOT NULL
        AND c.telegram_bot_hash = sha256(convert_to(t.token, 'UTF8'))
        AND u.is_active AND u.role IN ('owner','admin','master')
        AND p.is_active AND p.tracking_mode <> 'expense_only' AND p.min_stock > 0
        AND COALESCE((SELECT SUM(l.qty_remaining) FROM inventory.stock_lots l
          WHERE l.company_id = p.company_id AND l.product_id = p.id AND l.qty_remaining > 0), 0) < p.min_stock
      ORDER BY a.created_at, a.id LIMIT 1 FOR SHARE OF c, u, t SKIP LOCKED`, [companyId, scanned]);
    if (!target) {
      await client.query('COMMIT');
      return false;
    }
    scanned.push(target.id);
    const url = `https://api.telegram.org/bot${target.token}/sendMessage`;
    const body = JSON.stringify({ chat_id: target.chat_id, text: `⚠️ Критический остаток: ${target.product_name.slice(0, 200)}\nОсталось: ${target.stock_qty} ${target.unit.slice(0, 20)}; минимум: ${target.min_stock}.` });
    attempted = await persistAttempt(companyId, target.id);
    if (attempted) {
      // Метка уже видна другим сессиям. Telegram не даёт ключа идемпотентности:
      // между COMMIT и HTTP возможен сбой процесса, но повторять вслепую нельзя.
      ownership.signal.throwIfAborted();
      const response = await fetch(url, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, redirect: 'error', body,
        signal: AbortSignal.any([ownership.signal, AbortSignal.timeout(5_000)]), dispatcher: tgDispatcher,
      } as RequestInit);
      if (!response.ok || !(await response.json() as { ok?: boolean }).ok) throw new Error('Telegram отклонил сообщение');
      await client.query(`UPDATE inventory.low_stock_alerts SET telegram_sent_at = clock_timestamp()
        WHERE company_id = $1 AND id = $2`, [companyId, target.id]);
    }
    await client.query('COMMIT');
    return true;
  } catch {
    discard = true;
    console.warn(attempted ? '[tg] Не удалось подтвердить доставку складского уведомления'
      : '[tg] Не удалось подготовить складское уведомление к отправке');
    return false;
  } finally {
    client.removeListener('error', loseOwnership);
    client.release(discard);
  }
}

// Один цикл на процесс: параллельные тики не забирают друг у друга оба
// соединения. Между репликами ровно одну попытку разрешает UPDATE в PostgreSQL.
let active: Promise<void> | null = null;

export function deliverLowStockBatch(companyId: string): Promise<void> {
  if (!companyId) return Promise.resolve();
  if (active) return active;
  active = (async () => {
    const scanned: string[] = [];
    for (let count = 0; count < MAX_PER_TICK; count++) {
      if (!await tryNext(companyId, scanned)) return;
    }
  })().finally(() => { active = null; });
  return active;
}

export function startLowStockDelivery(companyId: string): () => Promise<void> {
  if (!companyId) return async () => {};
  const timer = setInterval(() => {
    if (active) return;
    void deliverLowStockBatch(companyId)
      .catch(() => { console.warn('[tg] Не удалось обработать очередь складских уведомлений'); });
  }, INTERVAL_MS);
  return async () => { clearInterval(timer); await active; };
}
