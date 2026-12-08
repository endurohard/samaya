// Любая доставка без проверенного human intent считается автоматической.
import { pool } from './store.js';
import { authorizeScenario } from './scenario-permit.js';

export const AUTO_REPLY_BLOCKED = Object.freeze({
  ok: false, blocked: true, reason: 'автоответ остановлен политикой обкатки',
});
const manualContexts = new WeakMap();
const companyId = () => process.env.DEFAULT_COMPANY_ID || '';
const validId = value => typeof value === 'string' && !!value.trim() && value === value.trim();

// Только доверенный серверный обработчик после authentication создаёт capability.
// Сериализация/копирование объекта уничтожает полномочия; поля body их не дают.
export function createManualContext({ companyId: company, actorId, target } = {}) {
  if (!validId(company) || !validId(actorId) || !target
      || !['dm', 'comment', 'live'].includes(target.kind) || !validId(target.id)) {
    throw new TypeError('неверный контекст ручной отправки');
  }
  const context = Object.freeze({});
  manualContexts.set(context, Object.freeze({ companyId: company, actorId: String(actorId), target: Object.freeze({ ...target }) }));
  return context;
}

export function isManualContext(context, target) {
  const value = context && manualContexts.get(context);
  return !!companyId() && !!value && value.companyId === companyId()
    && value.target.kind === target.kind && value.target.id === target.id;
}

function normalizeUsername(value) {
  return typeof value === 'string' ? value.trim().replace(/^@/, '').toLowerCase() : '';
}

async function currentPolicy() {
  if (!validId(companyId())) return null;
  const { rows } = await pool.query(
    'SELECT test_mode, test_users FROM ai.channel_settings WHERE company_id = $1 AND channel = $2',
    [companyId(), 'instagram'],
  );
  const row = rows[0];
  if (typeof row?.test_mode !== 'boolean' || !Array.isArray(row.test_users)
      || !row.test_users.every(u => typeof u === 'string')) return null;
  return row;
}

// Читаем фактического получателя строго в компании процесса, не supplied username.
export async function transportAllowed(target, { context, beforeSend, scenario, payload, consumeScenario = false } = {}) {
  try {
    if (!validId(companyId()) || !target || !validId(target.id)) return false;
    if (beforeSend && !(await beforeSend())) return false;
    if (target.kind === 'live') return target.id === 'page' && isManualContext(context, target);
    if (!['dm', 'comment'].includes(target.kind)) return false;
    const table = target.kind === 'dm' ? 'threads' : 'comments';
    const field = target.kind === 'dm' ? 'thread_id' : 'comment_id';
    const { rows } = await pool.query(
      `SELECT * FROM instagram.${table} WHERE company_id = $1 AND ${field} = $2`,
      [companyId(), target.id],
    );
    const row = rows[0];
    if (!row || (row.company_id && row.company_id !== companyId())) return false;
    // Разрешённый child нельзя подставить в произвольную чужую ветку.
    if (target.kind === 'comment' && target.parentId !== undefined
        && (row.parent_id || row.comment_id) !== target.parentId) return false;
    if (target.kind === 'comment' && target.parentId !== undefined && target.parentId !== target.id) {
      const parent = await pool.query(
        'SELECT * FROM instagram.comments WHERE company_id = $1 AND comment_id = $2',
        [companyId(), target.parentId],
      );
      if (!parent.rows[0] || (parent.rows[0].company_id && parent.rows[0].company_id !== companyId())) return false;
    }
    if (isManualContext(context, target)) return true;
    const policy = await currentPolicy();
    if (!policy) return false;
    // Scenario dispatch stays bound even for whitelisted recipients / OFF.
    if (scenario) return authorizeScenario(target, scenario, consumeScenario ? payload : (payload || scenario.payload), consumeScenario);
    if (!policy.test_mode) return true;
    const username = normalizeUsername(row.username);
    return !!username && policy.test_users.some(user => normalizeUsername(user) === username);
  } catch (e) {
    console.warn('[IG][обкатка] политика недоступна, отправка остановлена:', e.message);
    return false;
  }
}

export async function autoReplyAllowed(threadId) {
  return transportAllowed({ kind: 'dm', id: threadId });
}
