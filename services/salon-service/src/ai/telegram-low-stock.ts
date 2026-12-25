import { createHash } from 'node:crypto';
import { pool } from '../db';

type Incoming = {
  text?: unknown;
  caption?: unknown;
  chat?: { id?: number; type?: string };
  from?: { id?: number; is_bot?: boolean };
  sender_chat?: unknown;
  forward_origin?: unknown;
  forward_date?: unknown;
  via_bot?: unknown;
  is_automatic_forward?: boolean;
};

export async function interceptStockLink(companyId: string, token: string, m: Incoming | undefined, isMessage: boolean): Promise<boolean> {
  const text = typeof m?.text === 'string' ? m.text.trim() : '';
  const caption = typeof m?.caption === 'string' ? m.caption.trim() : '';
  const command = /^\/warehouse_link(?:\s|@|$)/i;
  if (!command.test(text) && !command.test(caption)) return false;

  const code = /^\/warehouse_link ([0-9a-f]{32})$/.exec(text)?.[1];
  const chatId = m?.chat?.id;
  if (!isMessage || !code || !companyId || m?.chat?.type !== 'private' || typeof chatId !== 'number'
    || !Number.isSafeInteger(chatId) || chatId <= 0 || m.from?.id !== chatId || m.from.is_bot !== false
    || m.sender_chat || m.forward_origin || m.forward_date || m.via_bot || m.is_automatic_forward) return true;

  // Проверка срока, совпадения бота и погашение кода идут под одним row lock.
  // Другой входящий или смена назначения не могут повторно использовать код.
  try {
    await pool.query(`UPDATE inventory.low_stock_config c
      SET telegram_chat_id = $3, telegram_bot_hash = $4, link_hash = NULL, link_bot_hash = NULL, link_expires_at = NULL
      FROM users.users u, salons.integration_credentials t
      WHERE c.company_id = $1 AND c.link_hash = $2 AND c.link_bot_hash = $4 AND c.link_expires_at > clock_timestamp()
        AND u.id = c.user_id AND u.company_id = c.company_id AND u.is_active AND u.role IN ('owner','admin','master')
        AND t.company_id = c.company_id AND t.provider = 'telegram' AND sha256(convert_to(t.token, 'UTF8')) = $4`,
    [companyId, createHash('sha256').update(code).digest(), chatId, createHash('sha256').update(token).digest()]);
  } catch {
    // Не логируем ни код, ни ошибку драйвера с возможными параметрами SQL.
    console.warn('[tg] Не удалось обработать привязку складских уведомлений');
  }
  return true;
}
