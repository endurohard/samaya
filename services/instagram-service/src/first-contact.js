import { createHash } from 'node:crypto';

// Сравниваем именно MID текущей пачки, а не количество сообщений или время.
// Ссылки Graph могут содержать токен: используем только курсор, не сам URL.
function nextCursor(page) {
  if (!page.paging?.next) return null;
  const after = page.paging.cursors?.after;
  if (!after || new URL(page.paging.next).searchParams.get('after') !== after) throw Error('cursor');
  return after;
}

export async function firstContact(company, thread, ids, graphCall) {
  try {
    if (!company || !/^\d+$/.test(thread) || !ids.length || ids.length > 50) return false;
    const signal = AbortSignal.timeout(12000);
    async function read(path, query) {
      const r = await graphCall('GET', path, { query, readSignal: signal });
      if (!r.ok || r.data?.error || !Array.isArray(r.data?.data)) throw Error('history');
      return r.data;
    }
    const inbox = await read('me/conversations', { platform:'instagram', user_id:thread,
      fields:'id,participants,messages.limit(50){id,from,created_time}' });
    if (inbox.data.length !== 1 || inbox.paging?.next) return false;
    const { id, participants, messages } = inbox.data[0];
    const people = participants?.data;
    if (typeof id !== 'string' || !/^[a-zA-Z0-9_=-]+$/.test(id) || !Array.isArray(people)
        || people.length !== 2 || !people.some(p => p.id === thread)
        || !people.some(p => p.id && p.id !== thread)) return false;
    const pending = new Set(ids);
    if (!Array.isArray(messages?.data) || messages.error || messages.data.length !== ids.length) return false;
    for (const m of messages.data) {
      if (m.from?.id !== thread || typeof m.id !== 'string' || !m.id) return false;
      const key = 'dm:' + createHash('sha256').update(`${company}:${m.id}`).digest('hex');
      if (!pending.delete(key)) return false;
    }
    if (pending.size) return false;
    const after = nextCursor(messages);
    if (!after) return true;
    const tail = await read(`${id}/messages`, {fields:'id,from,created_time',after,limit:50});
    // Instagram на конце истории возвращает пустую страницу с тем же курсором.
    if (tail.data.length) return false;
    const next = nextCursor(tail);
    return !next || next === after;
  } catch {
    console.warn('[IG] История Meta не подтверждена, автоприветствие пропущено');
    return false;
  }
}
