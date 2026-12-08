// Участие человека останавливает автоответ, кроме согласованной обкатки по DB-whitelist.
//
// 4 ноября, в первый день без режима обкатки, бот ответил поверх менеджера в
// 138 диалогах из 287: менеджер представлялся или спрашивал вес, а бот следом
// слал приветствие или «уточните город». Ещё в десятках диалогов бот
// дублировал автоответ самого Instagram на рекламное сообщение. Ответ бота в
// таких диалогах остаётся черновиком для администратора.
import { pool } from '../db';

/** Сколько часов бот молчит после ручного сообщения менеджера. */
export const HUMAN_PAUSE_HOURS = Number(process.env.AI_HUMAN_PAUSE_HOURS || 12);

/** Подпись, которой instagram-service помечает сообщения бота в переписке. */
export const BOT_AUTHOR = 'Ассистент';

function normalizedUsername(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const username = value.trim().replace(/^@/, '').toLowerCase();
  return /^(?!.*\.\.)[a-z0-9_](?:[a-z0-9._]{0,28}[a-z0-9_])?$/.test(username) ? username : null;
}

async function testAccountPauseExempt(companyId: string, threadId: string, db: Pick<typeof pool,'query'>): Promise<boolean> {
  try {
    const { rows } = await db.query(
      `SELECT company_id, channel, test_mode, test_users FROM ai.channel_settings
        WHERE company_id = $1 AND channel = $2`,
      [companyId, 'instagram'],
    );
    const settings = rows[0];
    if (settings?.company_id !== companyId || settings?.channel !== 'instagram'
        || settings.test_mode !== true || !Array.isArray(settings.test_users)
        || !settings.test_users.length) return false;
    const users = settings.test_users.map(normalizedUsername);
    if (users.some((username: string | null) => username === null)) return false;
    const result = await db.query(
      `SELECT company_id, thread_id, username FROM instagram.threads
        WHERE company_id = $1 AND thread_id = $2`,
      [companyId, threadId],
    );
    const thread = result.rows[0];
    if (thread?.company_id !== companyId || thread?.thread_id !== threadId) return false;
    const username = normalizedUsername(thread.username);
    return username !== null && users.includes(username);
  } catch {
    // Недоступная политика не отменяет обычную защиту разговора с сотрудником.
    return false;
  }
}

/**
 * Причина не отвечать автоматически или null, если можно.
 *
 * Сообщения бота узнаются двумя способами: по подписи «Ассистент» (её ставит
 * канал после отправки) и по совпадению с отправленным ответом в журнале —
 * второе покрывает переписку до появления подписи.
 *
 * Автоответ Instagram на рекламное сообщение приходит через 1–3 секунды после
 * реплики клиента и в журнале ассистента не значится. Ручным он не считается
 * (человек так быстро не пишет), иначе бот замолкал бы на каждом рекламном
 * диалоге. Но как «клиенту уже ответили» он учитывается — второй ответ на тот
 * же вопрос не нужен.
 *
 * Медиа без текста не учитываются: эхо отправленных ботом схем зон приходит
 * без подписи, а менеджер почти никогда не шлёт фото без слов.
 */
export async function humanTakeoverReason(
  companyId: string, threadId: string, hours = HUMAN_PAUSE_HOURS,
  // Транзакционный авторизатор уже держит клиент: второй checkout исчерпывал pool.
  db: Pick<typeof pool,'query'> = pool,
): Promise<string | null> {
  const { rows } = await db.query(
    `WITH msgs AS (
       SELECT m.from_me, m.sent_at,
              m.from_me AND (
                -- coalesce обязателен: у ручных сообщений подписи нет, и
                -- NULL = 'Ассистент' даёт NULL, а NOT NULL отбрасывает строку
                -- целиком — проверка молча не видела ни одного менеджера.
                coalesce(m.author_name, '') = $4
                OR EXISTS (
                  SELECT 1 FROM ai.reply_log l
                   WHERE l.company_id = m.company_id AND l.channel = 'instagram'
                     AND l.thread_id = m.thread_id AND l.action = 'sent'
                     AND l.reply = m.body
                     AND l.created_at BETWEEN m.sent_at - interval '5 minutes'
                                          AND m.sent_at + interval '1 minute')
              ) AS bot,
              m.from_me AND EXISTS (
                SELECT 1 FROM instagram.messages c
                 WHERE c.company_id = m.company_id AND c.thread_id = m.thread_id
                   AND NOT c.from_me
                   AND c.sent_at BETWEEN m.sent_at - interval '10 seconds' AND m.sent_at
              ) AS instant
         FROM instagram.messages m
        WHERE m.company_id = $1 AND m.thread_id = $2
          AND m.sent_at > now() - make_interval(hours => $3::int)
          AND coalesce(m.body, '') <> ''
     )
     SELECT EXISTS (SELECT 1 FROM msgs WHERE from_me AND NOT bot AND NOT instant) AS human,
            coalesce((SELECT from_me FROM msgs WHERE NOT bot
                       ORDER BY sent_at DESC LIMIT 1), false) AS answered,
            coalesce((SELECT from_me AND instant FROM msgs WHERE NOT bot
                       ORDER BY sent_at DESC LIMIT 1), false) AS answered_instant`,
    [companyId, threadId, Math.max(1, Math.round(hours)), BOT_AUTHOR],
  );
  const r = rows[0];
  // Согласованное исключение действует только для текущего DB-whitelist обкатки.
  // Второй stop тоже различает сотрудника и мгновенный автоответ Instagram:
  // разрешение тестировать после сотрудника не разрешает дублировать автоответ.
  const exempt = (r?.human || r?.answered) && await testAccountPauseExempt(companyId, threadId, db);
  if (r?.human && !exempt) return `диалог ведёт администратор — бот не отвечает сам ${hours} ч после его сообщения`;
  if (r?.answered && (!exempt || r.answered_instant !== false)) return 'клиенту уже ответили после его сообщения — нужен администратор';
  return null;
}
