import { createHash } from 'node:crypto';
import { pool } from '../db';

type Incoming = {
  text?: unknown;
  caption?: unknown;
  chat?: { id?: number; type?: string };
  from?: { id?: number; is_bot?: boolean };
  sender_chat?: unknown;
  sender_business_bot?: unknown;
  business_connection_id?: unknown;
  guest_query_id?: unknown;
  forward_origin?: unknown;
  forward_date?: unknown;
  forward_from?: unknown;
  forward_from_chat?: unknown;
  forward_sender_name?: unknown;
  forward_from_message_id?: unknown;
  forward_signature?: unknown;
  via_bot?: unknown;
  is_automatic_forward?: boolean;
  is_from_offline?: boolean;
  edit_date?: number;
  reply_to_message?: unknown;
  external_reply?: unknown;
  reply_to_story?: unknown;
  reply_to_checklist_task_id?: number;
  reply_to_poll_option_id?: string;
  quote?: unknown;
};

function exactCode(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const match = /^\/warehouse_link ([0-9a-f]{32})$/.exec(value);
  return match?.[0] === value ? match[1] : undefined;
}

type LinkResult = { consumed: boolean; redactText: boolean; redactCaption: boolean };

function directPrivateChat(m: Incoming | undefined): number | null {
  const chatId = m?.chat?.id;
  return m?.chat?.type === 'private' && typeof chatId === 'number'
    && Number.isSafeInteger(chatId) && chatId > 0 && m.from?.id === chatId && m.from.is_bot === false
    && !m.sender_chat && !m.sender_business_bot && !m.business_connection_id && !m.guest_query_id
    && !m.forward_origin && !m.forward_date && !m.forward_from && !m.forward_from_chat
    && !m.forward_sender_name && !m.forward_from_message_id && !m.forward_signature && !m.via_bot
    && !m.is_automatic_forward && !m.is_from_offline && !m.edit_date
    && !m.reply_to_message && !m.external_reply && !m.reply_to_story && !m.quote
    && m.reply_to_checklist_task_id === undefined && m.reply_to_poll_option_id === undefined && m.caption === undefined
    ? chatId : null;
}

export function stockIdRequest(m: Incoming | undefined): number | null {
  return m?.text === '/warehouse_id' ? directPrivateChat(m) : null;
}

export async function inspectStockLink(companyId: string, token: string, m: Incoming | undefined, isMessage: boolean): Promise<LinkResult> {
  const textCode = exactCode(m?.text);
  const captionCode = exactCode(m?.caption);
  // Точная служебная команда никогда не должна стать текстом ответа клиенту, даже если код уже погашен.
  const result = { consumed: false, redactText: !!textCode, redactCaption: !!captionCode };
  if (!companyId || (!textCode && !captionCode)) return result;
  const chatId = isMessage ? directPrivateChat(m) : null;

  const handle = async (code: string, claim: number | null) => {
    // Код не выбирает получателя: ID личного чата задан назначенным сотрудником в CRM
    // до того, как команда стала известна Telegram. Раскрытый код можно только отозвать.
    const { rows } = await pool.query<{ bound: boolean }>(`WITH live AS (
        SELECT c.company_id, COALESCE(c.link_chat_id = $3::bigint AND u.is_active
          AND u.role IN ('owner','admin','master'), false) AS bound
        FROM inventory.low_stock_config c
        JOIN users.users u ON u.id = c.user_id AND u.company_id = c.company_id
        JOIN salons.integration_credentials t ON t.company_id = c.company_id AND t.provider = 'telegram'
        WHERE c.company_id = $1 AND c.link_hash = $2 AND c.link_bot_hash = $4
          AND c.link_expires_at > clock_timestamp() AND sha256(convert_to(t.token, 'UTF8')) = $4
        FOR UPDATE OF c NOWAIT FOR SHARE OF u, t NOWAIT
      ) UPDATE inventory.low_stock_config c
        SET telegram_chat_id = CASE WHEN live.bound THEN $3 ELSE c.telegram_chat_id END,
            telegram_bot_hash = CASE WHEN live.bound THEN $4 ELSE c.telegram_bot_hash END,
            link_hash = NULL, link_bot_hash = NULL, link_expires_at = NULL, link_chat_id = NULL
        FROM live WHERE c.company_id = live.company_id RETURNING live.bound`,
    [companyId, createHash('sha256').update(code).digest(), claim, createHash('sha256').update(token).digest()]);
    return rows[0];
  };

  if (textCode) {
    const outcome = await handle(textCode, chatId);
    result.consumed = outcome?.bound === true;
  }
  if (captionCode && captionCode !== textCode) await handle(captionCode, null);
  return result;
}
