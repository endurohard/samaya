import type { PoolClient } from 'pg';
import type { Decision } from './classifier';
import { pool } from '../db';

// Смотрим именно итоговую строку: цену мог вписать человек без метки прайса.
export async function unsafeReply(company: string, text: string, topic: string | null, db: Pick<PoolClient, 'query'> = pool) {
  if (/\{\s*(?:цена|price)/iu.test(text)) return true;
  try {
    const { rows } = await db.query('SELECT true AS blocked WHERE ai.reply_is_unsafe($1,$2,$3)', [company, text, topic]);
    return rows.length !== 0;
  } catch (e) {
    console.warn('[ai] проверка снятых услуг недоступна:', (e as Error).message);
    return true;
  }
}

export const unsafeReason = 'Ответ содержит недоступную услугу или непроверенную цену. Проверьте шаблон и прайс.';

export async function checkedDecision(company: string, d: Decision, intro: string[] = []): Promise<Decision> {
  const text = [d.greeting, ...intro, d.reply].filter(Boolean).join('\n');
  if (!text || !(await unsafeReply(company, text, d.topic))) return d;
  return { ...d, action: 'draft', reply: null, greeting: undefined, legsIntro: false, reason: unsafeReason };
}
