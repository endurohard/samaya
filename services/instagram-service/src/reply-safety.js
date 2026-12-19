import { pool } from './store.js';

export const UNSAFE_REPLY = Object.freeze({ ok: false, blocked: true,
  error: 'Услуга или цена недоступна. Проверьте текст и действующий прайс.' });

// В отличие от обкатки, проверка содержимого обязательна и для сотрудника:
// старый черновик может быть открыт ещё до снятия услуги.
export async function unsafeReply(text, topic = null) {
  if (!text && !topic) return false;
  if (/\{\s*(?:цена|price)/iu.test(text)) return true;
  try {
    const { rows } = await pool.query('SELECT true AS blocked WHERE ai.reply_is_unsafe($1,$2,$3)',
      [process.env.DEFAULT_COMPANY_ID, text, topic]);
    return rows.length !== 0;
  } catch (e) {
    console.warn('[IG] недоступна проверка снятых услуг:', e.message);
    return true;
  }
}