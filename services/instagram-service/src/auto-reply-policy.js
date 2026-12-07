// Обкатка относится только к ассистенту, не к ручным ответам менеджера.
import { channelSettings, threadUsername } from './store.js';

export const AUTO_REPLY_BLOCKED = Object.freeze({
  ok: false, blocked: true, reason: 'автоответ остановлен политикой обкатки',
});

function normalizeUsername(value) {
  return String(value || '').trim().replace(/^@/, '').toLowerCase();
}

// Нельзя использовать снимок из входящего webhook: очередь и LLM ждут секунды,
// за которые владелец может включить обкатку или удалить ник из списка.
export async function autoReplyAllowed(threadId) {
  try {
    const policy = await channelSettings('instagram');
    if (!policy.testMode) return true;
    const username = normalizeUsername(await threadUsername(threadId));
    return !!username && Array.isArray(policy.testUsers)
      && policy.testUsers.some(user => normalizeUsername(user) === username);
  } catch (e) {
    // Неизвестная политика не даёт разрешения; отказ БД — не ошибка Meta.
    console.warn('[IG][обкатка] политика недоступна, автоответ остановлен:', e.message);
    return false;
  }
}
