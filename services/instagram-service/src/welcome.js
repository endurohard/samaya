import { firstContact } from './first-contact.js';
import { pool } from './store.js';

// Создаётся только для сохранённых входящих webhook. Ни HTTP body,
// ни копия объекта не позволяют заменить адресата или дописать текст.
const snapshots = new WeakMap();
async function check(input) {
  const token = process.env.INTERNAL_TOKEN;
  if (!token || process.env.INSTAGRAM_AUTOREPLY !== 'true'
      || input.company_id !== process.env.DEFAULT_COMPANY_ID) return null;
  try {
    const base = process.env.SALON_SERVICE_URL || 'http://salon-service:3002';
    const r = await fetch(`${base}/api/salons/ai/welcome`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify(input), signal: AbortSignal.timeout(5000),
    });
    const data = r.ok && await r.json();
    return data?.ok === true && typeof data.body === 'string' ? data.body : null;
  } catch { return null; }
}

export async function prepareWelcome(threadId, batch) {
  if (!batch.length || !batch.every(b => b.inbound)) return null;
  const input = { company_id: process.env.DEFAULT_COMPANY_ID, thread_id: threadId, ids: batch.map(b => b.inbound) };
  const body = await check(input);
  if (!body) return null;
  const { graphCall } = await import('./graph.js');
  if (!await firstContact(input.company_id, threadId, input.ids, graphCall)) return null;
  const context = Object.freeze({ body });
  snapshots.set(context, { ...input, body });
  return context;
}

export async function claimWelcome(context, threadId, text) {
  const snapshot = snapshots.get(context);
  if (!snapshot || snapshot.thread_id !== threadId || snapshot.body !== text) return false;
  snapshots.delete(context);
  return await check(snapshot) === text;
}

// Дополнительное ограничение на каждой части обычного ответа. Оно
// не даёт права отправить ответ без штатного решения и whitelist.
export async function topicStillEnabled(topic) {
  if (!topic) return false;
  try {
    const r = await pool.query(`SELECT 1 FROM ai.reply_templates
      WHERE company_id=$1 AND topic=$2 AND enabled AND autosend`, [process.env.DEFAULT_COMPANY_ID, topic]);
    return r.rowCount === 1;
  } catch { return false; }
}

// Отдельная отправка нужна, когда склейка обрежет ответ Graph.
export function combineWelcome(d, body) {
  const first = d.reply_parts?.[0];
  if (first && first.type !== 'text') return false;
  const text = first ? first.text : d.reply;
  if (!text) return false;
  // Вопрос Contour сверяется с журналом дословно, включая начало строки.
  const rest = d.topic === 'contour_lift' ? text
    : text.startsWith(body) ? text.slice(body.length).trimStart()
    : text.replace(/^\s*(?:здравствуйте|здравствуй|добрый (?:день|вечер)|доброе утро|привет)(?=[\s!.,)]|$)[\s!.,)🌷🌹💖🤍❤️]*/iu, '');
  const combined = rest ? `${body}\n\n${rest}` : body;
  if (combined.length > 1000) return false;
  if (first) first.text = combined;
  else d.reply = combined;
  return true;
}
