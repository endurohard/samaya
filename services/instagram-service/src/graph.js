// Официальный путь к Instagram Direct: Graph API вместо браузера.
//
// Чем это лучше puppeteer-сессии, которая живёт в instagram.js:
// нет Chromium в контейнере, нет риска чекпоинта и блокировки за
// «подозрительную активность», сообщения приходят мгновенно по webhook, а
// не находятся обходом инбокса раз в 15 минут. Браузерный путь остаётся
// рабочим и нужен, пока Meta не одобрила Advanced Access: без него webhook
// доставляет только сообщения от людей с ролью в приложении.
//
// Токен сюда не передаётся параметром и не хранится в этом сервисе: он
// лежит в salons.integration_credentials и читается при каждой отправке.
// Причина — один источник правды: токен перевыпускают в админке, и
// закэшированная копия пережила бы перевыпуск и начала бы молча отказывать.
import crypto from 'crypto';
import { claimWelcome } from './welcome.js';
import { AUTO_REPLY_BLOCKED, transportAllowed } from './auto-reply-policy.js';
import { pool } from './store.js';

import { unsafeReply, UNSAFE_REPLY } from './reply-safety.js';
const COMPANY_ID = process.env.DEFAULT_COMPANY_ID || '';
// Строка, которую Meta присылает при подключении webhook. Её же владелец
// вписывает в кабинете приложения — она не секрет, а взаимная сверка.
const VERIFY_TOKEN = process.env.INSTAGRAM_VERIFY_TOKEN || '';
// Секрет приложения Meta. Нужен, чтобы проверять подпись входящих: без неё
// webhook-эндпоинт принимает что угодно от кого угодно.
const APP_SECRET = process.env.INSTAGRAM_APP_SECRET || '';
// Секрет ПРИЛОЖЕНИЯ INSTAGRAM — он свой, со страницы «API setup with
// Instagram login», и не совпадает с секретом основного приложения Meta.
// В варианте Instagram Login уведомления подписаны именно им: проверка
// чужим секретом даёт вечное «подпись не совпадает».
const IG_APP_SECRET = process.env.INSTAGRAM_IG_APP_SECRET || '';

const PROXY = process.env.INSTAGRAM_SOCKS_PROXY || '';

// Запросы к Meta идут через тот же VLESS-мост, что и браузер WhatsApp:
// прямого маршрута до graph.facebook.com с этого сервера нет (DNS отдаёт
// ENOTFOUND), а выход голландским адресом для российского аккаунта —
// повод для блокировки. Агент задаётся явно, потому что в окружении
// контейнера есть системные HTTPS_PROXY, и undici подхватывает их молча.
let dispatcher;
try {
  const { ProxyAgent, Agent } = await import('undici');
  dispatcher = PROXY ? new ProxyAgent(PROXY) : new Agent({ connect: { timeout: 10_000 } });
} catch (e) {
  // Молчать здесь нельзя: без undici запрос уходит напрямую, упирается в
  // ENOTFOUND и возвращается как «профиль не получен» — выглядит это как
  // пустой ответ Meta, а не как отсутствующая зависимость. Один раз на
  // таком молчании уже потеряли время.
  console.error('[IG] undici недоступен:', e.message,
    '— запросы к Meta пойдут без прокси и, скорее всего, не пройдут');
  dispatcher = undefined;
}

/** Учётные данные интеграции из общей таблицы. */
export async function credentials() {
  const { rows } = await pool.query(
    `SELECT token, meta FROM salons.integration_credentials
      WHERE company_id = $1 AND provider = 'instagram'`,
    [COMPANY_ID],
  );
  const row = rows[0];
  if (!row?.token) return null;
  const meta = row.meta || {};
  return {
    token: row.token,
    igId: meta.ig_id || null,
    host: meta.host || 'graph.facebook.com',
    version: meta.api_version || 'v23.0',
    username: meta.username || null,
  };
}

/**
 * Проверка подписи webhook.
 *
 * Meta подписывает тело запроса секретом приложения. Без проверки любой,
 * кто узнает адрес эндпоинта, сможет подбрасывать в CRM выдуманные
 * сообщения от имени клиентов — а эндпоинт по своей природе открыт наружу
 * без авторизации.
 *
 * Сравнение через timingSafeEqual: обычное === по строке утекает позицию
 * первого несовпавшего байта и позволяет подобрать подпись.
 */
export function verifySignature(rawBody, header) {
  // Два возможных секрета: у Instagram Login — секрет приложения Instagram,
  // у Facebook Login — секрет основного приложения. Какой именно подписал
  // уведомление, заранее не известно, поэтому проверяем оба и принимаем,
  // если совпал любой. Это не ослабляет защиту: подобрать нужно по-прежнему
  // полный HMAC, просто допустимых ключей два.
  const secrets = [IG_APP_SECRET, APP_SECRET].filter(Boolean);
  if (!secrets.length) {
    return { ok: false, reason: 'не задан ни INSTAGRAM_IG_APP_SECRET, ни INSTAGRAM_APP_SECRET' };
  }
  if (!header) return { ok: false, reason: 'нет заголовка подписи' };

  const got = String(header).replace(/^sha256=/, '');
  const a = Buffer.from(got, 'hex');
  for (const secret of secrets) {
    const want = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
    const b = Buffer.from(want, 'hex');
    // timingSafeEqual требует равной длины и не терпит мусорного заголовка.
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) return { ok: true };
  }
  return { ok: false, reason: 'подпись не совпадает' };
}

/** Ответ на подключение webhook (GET-проверка от Meta). */
export function verifyChallenge(query) {
  if (!VERIFY_TOKEN) return { ok: false, reason: 'INSTAGRAM_VERIFY_TOKEN не задан' };
  if (query['hub.mode'] !== 'subscribe') return { ok: false, reason: 'неизвестный режим' };
  if (query['hub.verify_token'] !== VERIFY_TOKEN) return { ok: false, reason: 'токен проверки не совпадает' };
  return { ok: true, challenge: String(query['hub.challenge'] ?? '') };
}

/**
 * Разобрать уведомление Meta в плоский список сообщений.
 *
 * Формат webhook вложенный и необязательный почти во всём, поэтому разбор
 * вынесен отдельно: так его видно целиком и можно проверить без сети.
 *
 * is_echo помечает сообщения, отправленные нами же (в том числе с телефона
 * администратора) — их надо сохранять в историю, но не отвечать на них.
 */
export function parseWebhook(body) {
  const out = [];
  for (const entry of body?.entry ?? []) {
    // Два формата одного события.
    //
    // Живой Direct приходит как entry[].messaging[] — так описано в
    // документации Messenger Platform, и так шлёт Instagram в бою.
    //
    // Но кнопка «Отправить на сервер» в кабинете Meta шлёт формат подписок
    // Graph API: entry[].changes[] с field: "messages", а само событие
    // лежит в changes[].value. Без второй ветки тестовое событие молча
    // проходит мимо: сервис отвечает 200, в логах пусто, и выглядит это
    // как будто webhook не работает.
    const events = [
      ...(entry.messaging ?? []),
      ...(entry.changes ?? [])
        .filter(c => c.field === 'messages' && c.value)
        .map(c => c.value),
    ];
    for (const m of events) {
      const msg = m.message;
      if (!msg) continue;
      // Удаление сообщения клиентом: отдельное событие, не текст.
      if (msg.is_deleted) continue;

      const fromMe = !!msg.is_echo;
      // Для входящего собеседник — отправитель, для нашего эха — получатель.
      const peer = fromMe ? m.recipient?.id : m.sender?.id;
      if (!peer) continue;

      const attachments = msg.attachments ?? [];
      const at = new Date(Number(m.timestamp));
      const missingTimestamp = !(at.getTime() > 0);
      out.push({
        mid: msg.mid || null,
        ...(missingTimestamp ? { missingTimestamp: true } : {}),
        threadId: String(peer),
        fromMe,
        text: msg.text || '',
        // Тип по первому вложению: смешанные сообщения Direct не присылает.
        type: attachments.length ? (attachments[0].type || 'media') : 'text',
        mediaUrl: attachments[0]?.payload?.url || null,
        unsupported: !!msg.is_unsupported,
        at: missingTimestamp ? new Date() : at,
      });
    }
  }
  return out;
}

/**
 * Отправить сообщение в Direct.
 *
 * Отвечать можно только в течение 24 часов с последнего сообщения клиента
 * (правило Meta). Поэтому ошибку 10/551 переводим в понятный текст: иначе
 * администратор видит код и не понимает, что ответ просто опоздал.
 */
/**
 * Отправить вложение в Direct.
 *
 * Файл УХОДИТ ТЕЛОМ ЗАПРОСА, а не ссылкой. Ссылочный способ
 * (payload.url) у подключения через Instagram Login не работает вовсе:
 * Meta отвечает «Upload failed» (2018007) даже на заведомо доступный
 * файл со стороннего CDN, причём за файлом не приходит ни одного
 * запроса — то есть она отказывает, не пытаясь скачать. Загрузка тем же
 * токеном и аккаунтом проходит с первого раза.
 *
 * Поэтому принимаем Buffer, а не URL. Публичная подписанная ссылка
 * остаётся в сервисе, но нужна уже только для просмотра вложений в
 * админке.
 */
async function sendMediaMessageOnce(recipientIgsid, file, kind = 'image', opts) {
  const cred = await credentials();
  if (!cred) return { ok: false, error: 'токен Instagram не сохранён (Настройки → Интеграции)' };
  if (!cred.igId && !cred.host.includes('graph.instagram.com')) {
    return { ok: false, error: 'в интеграции не записан id аккаунта Instagram' };
  }
  const viaInstagramLogin = cred.host.includes('graph.instagram.com');
  const target = viaInstagramLogin ? 'me' : cred.igId;
  const type = kind === 'video' ? 'video' : (kind === 'audio' ? 'audio' : 'image');

  const mediaOpts = { ...opts, consumeScenario: true,
    payload: type === 'image' && Buffer.isBuffer(file?.buf) && file.buf.length
      ? { type: 'photo', asset: file.asset, sha256: crypto.createHash('sha256').update(file.buf).digest('hex') } : null };

  // Уже загруженное вложение отправляется по attachment_id — это и есть
  // причина кэша: схемы зон одни и те же, а загрузка 100 КБ на каждое
  // сообщение связки заметно её замедляет.
  const body = file?.attachmentId && !opts?.scenario
    ? JSON.stringify({
        recipient: { id: String(recipientIgsid) },
        message: { attachment: { type, payload: { attachment_id: String(file.attachmentId) } } },
      })
    : null;

  try {
    let r;
    if (body) {
      if (!(await transportAllowed({ kind: 'dm', id: recipientIgsid }, mediaOpts))) return AUTO_REPLY_BLOCKED;
      r = await fetch(`https://${cred.host}/${cred.version}/${target}/messages`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${cred.token}`, 'Content-Type': 'application/json' },
        body,
        signal: AbortSignal.timeout(60_000),
        dispatcher,
      });
    } else {
      if (!Buffer.isBuffer(file?.buf) || !file.buf.length) {
        return { ok: false, error: 'файл вложения пуст' };
      }
      const fd = new FormData();
      fd.append('recipient', JSON.stringify({ id: String(recipientIgsid) }));
      fd.append('message', JSON.stringify({ attachment: { type, payload: { is_reusable: false } } }));
      fd.append('filedata', new Blob([file.buf], { type: file.mime || 'image/jpeg' }),
        file.name || 'file.jpg');
      if (!(await transportAllowed({ kind: 'dm', id: recipientIgsid }, mediaOpts))) return AUTO_REPLY_BLOCKED;
      r = await fetch(`https://${cred.host}/${cred.version}/${target}/messages`, {
        method: 'POST',
        // Content-Type не ставим руками: FormData сам добавит boundary,
        // без которого Meta не разберёт тело.
        headers: { Authorization: `Bearer ${cred.token}` },
        body: fd,
        signal: AbortSignal.timeout(120_000), // загрузка дольше, чем отправка ссылки
        dispatcher,
      });
    }

    const resBody = await r.json().catch(() => ({}));
    if (!r.ok) {
      const err = resBody?.error || {};
      let msg = err.message || `HTTP ${r.status}`;
      if (err.code === 10 || err.error_subcode === 2534022) {
        msg = 'прошло больше 24 часов с сообщения клиента — Instagram не принимает ответ';
      } else if (err.code === 190) {
        msg = 'токен недействителен или истёк — обновите его в Настройках';
      } else if (err.error_subcode === 2018047 || err.error_subcode === 2018007) {
        // Отличаем «файл не тот» от «ссылка недоступна»: теперь файл уходит
        // телом, поэтому причина в самом файле (формат, размер), а не в сети.
        msg = `Instagram не принял файл: ${msg} (формат или размер)`;
      }
      return { ok: false, error: msg, code: err.code };
    }
    return { ok: true, messageId: resBody.message_id || null };
  } catch (e) {
    return { ok: false, error: `сеть: ${e.message}` };
  }
}

/**
 * Загрузить файл в Meta один раз и получить attachment_id.
 *
 * Нужен для повторно отправляемых картинок (схемы зон): по id сообщение
 * уходит без загрузки файла. Вызывающий кэширует id сам — здесь только
 * сетевая часть.
 */
export async function uploadAttachment(buf, mime = 'image/jpeg', name = 'file.jpg', kind = 'image') {
  const cred = await credentials();
  if (!cred) return { ok: false, error: 'токен Instagram не сохранён (Настройки → Интеграции)' };
  if (!Buffer.isBuffer(buf) || !buf.length) return { ok: false, error: 'файл пуст' };
  const target = cred.host.includes('graph.instagram.com') ? 'me' : cred.igId;
  const type = kind === 'video' ? 'video' : (kind === 'audio' ? 'audio' : 'image');
  try {
    const fd = new FormData();
    // is_reusable: true — иначе id живёт только на одну отправку, и кэш
    // хранил бы недействительные значения.
    fd.append('message', JSON.stringify({ attachment: { type, payload: { is_reusable: true } } }));
    fd.append('filedata', new Blob([buf], { type: mime }), name);
    const r = await fetch(`https://${cred.host}/${cred.version}/${target}/message_attachments`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${cred.token}` },
      body: fd,
      signal: AbortSignal.timeout(120_000),
      dispatcher,
    });
    const body = await r.json().catch(() => ({}));
    if (!r.ok || !body?.attachment_id) {
      const err = body?.error || {};
      return { ok: false, error: err.message || `HTTP ${r.status}`, code: err.code };
    }
    return { ok: true, attachmentId: String(body.attachment_id) };
  } catch (e) {
    return { ok: false, error: `сеть: ${e.message}` };
  }
}

async function sendMessageOnce(recipientIgsid, text, opts) {
  const wireText = String(text).slice(0, 1000);
  const cred = await credentials();
  if (!cred) return { ok: false, error: 'токен Instagram не сохранён (Настройки → Интеграции)' };
  // Для Instagram Login id не нужен — он зашит в токен (путь /me/messages).
  if (!cred.igId && !cred.host.includes('graph.instagram.com')) {
    return { ok: false, error: 'в интеграции не записан id аккаунта Instagram' };
  }

  // Путь зависит от варианта подключения:
  //   Instagram Login  -> graph.instagram.com/<ver>/me/messages
  //   Facebook Login   -> graph.facebook.com/<ver>/<ig-id>/messages
  // У Instagram Login идентификатор аккаунта берётся из самого токена, и
  // подстановка igId в путь даёт ошибку «Unsupported post request».
  const viaInstagramLogin = cred.host.includes('graph.instagram.com');
  const target = viaInstagramLogin ? 'me' : cred.igId;
  const url = `https://${cred.host}/${cred.version}/${target}/messages`;
  try {
    // У сценария единственный путь — сверка точного payload и цен в salon-service.
    // Исключаем все ветки, где ручной контекст или приветствие заменяют эту сверку.
    if (opts.scenario && (opts.context || opts.welcome || opts.prefix)) return AUTO_REPLY_BLOCKED;
    if (!opts.scenario && await unsafeReply(wireText)) return UNSAFE_REPLY;
    // Склейка не получает исключения: после захвата остаётся обычный
    // транспортный допуск. Без него разрешён только точный одиночный текст.
    if (opts.prefix && (text !== wireText || !wireText.startsWith(opts.prefix.body)
        || !await claimWelcome(opts.prefix, recipientIgsid, opts.prefix.body))) return AUTO_REPLY_BLOCKED;
    if (opts.welcome) {
      if (text !== wireText || !await claimWelcome(opts.welcome, recipientIgsid, wireText)) return AUTO_REPLY_BLOCKED;
    } else if (!(await transportAllowed({ kind: 'dm', id: recipientIgsid }, {

      ...opts, payload: { type: 'text', text: wireText }, consumeScenario: true,
    }))) return AUTO_REPLY_BLOCKED;
    const r = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cred.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        recipient: { id: String(recipientIgsid) },
        message: { text: wireText },
      }),
      signal: AbortSignal.timeout(20_000),
      dispatcher,
    });
    const body = await r.json().catch(() => ({}));
    if (!r.ok) {
      const err = body?.error || {};
      const code = err.code;
      let msg = err.message || `HTTP ${r.status}`;
      if (code === 10 || err.error_subcode === 2534022) {
        msg = 'прошло больше 24 часов с сообщения клиента — Instagram не принимает ответ';
      } else if (code === 190) {
        msg = 'токен недействителен или истёк — обновите его в Настройках';
      }
      return { ok: false, error: msg, code };
    }
    return { ok: true, messageId: body.message_id || null };
  } catch (e) {
    return { ok: false, error: `сеть: ${e.message}` };
  }
}

// ── Повтор при сетевом сбое ──
//
// Маршрут до Meta идёт через VLESS-мост, и мост моргает: одна неудачная
// попытка из сотни. Без повтора цена такого моргания — потерянный ответ
// клиенту: решение в журнале стоит `sent`, ответа в переписке нет, а
// черновик, в который падал ответ, снимается первым же действием
// администратора и исчезает без следа. Ровно так пропал ответ о цене
// липосакции рук в живом диалоге.
//
// Повторяем ТОЛЬКО сетевые сбои. Отказ самой Meta (истёкший токен, окно
// 24 часа, неподходящая ссылка на файл) при повторе ответит то же самое:
// три одинаковых отказа вместо одного лишь задержат черновик.
const RETRY_DELAYS = [1500, 4000];

/** Сбой доставки, а не отказ Meta: имеет смысл повторить. */
function isTransport(r) {
  return !r.code && /^сеть:/.test(r.error || '');
}

async function withRetry(what, attempt) {
  let last = await attempt();
  if (last.ok) return last;
  for (let i = 0; i < RETRY_DELAYS.length && isTransport(last); i++) {
    await new Promise(r => setTimeout(r, RETRY_DELAYS[i]));
    console.warn(`[IG] ${what}: ${last.error} — попытка ${i + 2} из ${RETRY_DELAYS.length + 1}`);
    last = await attempt();
    if (last.ok) {
      console.log(`[IG] ${what}: прошло с попытки ${i + 2}`);
      return last;
    }
  }
  return last;
}

// Проверка стоит внутри попытки, после credentials и прямо перед fetch:
// повтор после сетевой паузы тоже не должен обходить новую обкатку.
export async function sendMessage(recipientIgsid, text, opts = {}) {
  if (opts.scenario || opts.welcome || opts.prefix) return sendMessageOnce(recipientIgsid, text, opts);
  return withRetry('отправка текста', () => sendMessageOnce(recipientIgsid, text, opts));
}

export async function sendMediaMessage(recipientIgsid, file, kind = 'image', opts = {}) {
  if (opts.scenario) return sendMediaMessageOnce(recipientIgsid, file, kind, opts);
  return withRetry('отправка вложения', () => sendMediaMessageOnce(recipientIgsid, file, kind, opts));
}

/**
 * Произвольный вызов Graph API — для комментариев (чтение, ответ, скрытие,
 * приватный ответ). Путь относительный: «me/media», «<id>/replies».
 *
 * Токен идёт заголовком, а не в адресе: адрес попадает в логи прокси и в
 * тексты ошибок. Сетевые сбои повторяются тем же порядком, что отправка.
 */
export async function graphCall(method, relPath, { query = {}, body = null, context, beforeSend, commentId, scenario, readSignal } = {}) {
  // Snapshot before any await: the policy and wire must see identical bytes.
  const wireBody = body ? JSON.stringify(body) : null;
  body = wireBody ? JSON.parse(wireBody) : null;
  query = { ...query };
  // Универсальный wrapper тоже sink: caller не может забыть guard или
  // подменить subject разрешённым комментарием для произвольного parent.
  const verb = String(method).toUpperCase();
  const path = String(relPath);
  if (!/^[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)?$/.test(path)) return AUTO_REPLY_BLOCKED;
  // Graph поддерживает method override; read wrapper не должен стать POST.
  if (Object.keys(query).some(key => /^(method|batch|recipient)$/i.test(key) || (/^message$/i.test(key) && !(verb === 'POST' && /^[A-Za-z0-9_-]+\/replies$/.test(path))))
      || (body && Object.keys(body).some(key => /^(method|batch)$/i.test(key)))) return AUTO_REPLY_BLOCKED;
  let deliveryTarget;
  if (verb === 'POST') {
    if (/^[A-Za-z0-9_-]+\/messages$/.test(path)) {
      const recipient = body?.recipient;
      if (!recipient || Object.keys(recipient).length !== 1) return AUTO_REPLY_BLOCKED;
      if (typeof recipient.id === 'string') deliveryTarget = { kind: 'dm', id: recipient.id };
      else if (typeof recipient.comment_id === 'string') deliveryTarget = { kind: 'comment', id: recipient.comment_id };
      else return AUTO_REPLY_BLOCKED;
    } else if (/^[A-Za-z0-9_-]+\/replies$/.test(path)) {
      const parentId = path.split('/')[0];
      deliveryTarget = { kind: 'comment', id: commentId || parentId, parentId };
    } else if (!(Object.keys(query).length === 1 && ['true', 'false'].includes(query.hide) && !body && !path.includes('/'))) {
      // Незнакомый POST не получает исключение по умолчанию. Hide — только
      // модерация, message_attachments вынесен в отдельный upload без recipient.
      return AUTO_REPLY_BLOCKED;
    }
  } else if (!['GET', 'DELETE'].includes(verb)) return AUTO_REPLY_BLOCKED;
  const cred = await credentials();
  if (!cred) return { ok: false, error: 'токен Instagram не сохранён (Настройки → Интеграции)' };
  const target = cred.host.includes('graph.instagram.com') ? 'me' : cred.igId;
  const p = String(relPath).replace(/^me(?=\/|$)/, target);
  const params = new URLSearchParams(query);
  const qs = params.toString();
  const content = [];
  // Универсальный POST принимает и query.message (комментарии), и вложенные
  // строки в JSON. Сравниваем значения, а не экранированное тело запроса.
  function collect(value) {
    if (typeof value === 'string') content.push(value);
    else if (value && typeof value === 'object') Object.values(value).forEach(collect);
  }
  if (deliveryTarget) {
    collect(body?.message);
    for (const [key, value] of params) if (/^message$/i.test(key)) content.push(value);
  }
  const url = `https://${cred.host}/${cred.version}/${p}${qs ? `?${qs}` : ''}`;
  const once = async () => {
    try {
      const payload = deliveryTarget?.kind === 'dm' && body?.message
        && Object.keys(body).length === 2 && Object.keys(body.message).length === 1
        && typeof body.message.text === 'string' && !Object.keys(query).length
        ? { type: 'text', text: body.message.text } : null;
      if (scenario && (context || !payload)) return AUTO_REPLY_BLOCKED;
      if (deliveryTarget && !scenario && await unsafeReply(content.join('\n'))) return UNSAFE_REPLY;
      if (deliveryTarget && !(await transportAllowed(deliveryTarget,
        { context, beforeSend, scenario, payload, consumeScenario: true }))) return AUTO_REPLY_BLOCKED;
      const r = await fetch(url, {
        method,
        headers: {
          Authorization: `Bearer ${cred.token}`,
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(wireBody ? { body: wireBody } : {}),
        signal: verb === 'GET' && readSignal || AbortSignal.timeout(20_000),
        dispatcher,
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) {
        const err = data?.error || {};
        let msg = err.message || `HTTP ${r.status}`;
        if (err.code === 190) msg = 'токен недействителен или истёк — обновите его в Настройках';
        return { ok: false, error: msg, code: err.code || r.status, subcode: err.error_subcode };
      }
      return { ok: true, data };
    } catch (e) {
      return { ok: false, error: `сеть: ${e.cause?.code || e.message}` };
    }
  };
  return scenario || (verb === 'GET' && readSignal) ? once() : withRetry(`Graph ${method} ${p.split('?')[0]}`, once);
}

/**
 * Профиль собеседника по его IGSID.
 *
 * Webhook присылает только идентификатор, без ника и имени — поэтому в
 * списке диалогов строка выглядит как «без имени». Ник запрашивается
 * отдельным вызовом и кладётся в карточку диалога один раз.
 *
 * Ошибку не поднимаем наверх: без ника переписка всё равно работает, а
 * падение здесь сорвало бы сохранение самого сообщения.
 */
export async function fetchProfile(igsid) {
  const cred = await credentials();
  if (!cred) return null;
  const url = `https://${cred.host}/${cred.version}/${igsid}`
    + `?fields=name,username,profile_pic&access_token=${encodeURIComponent(cred.token)}`;
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(15_000), dispatcher });
    if (!r.ok) {
      const t = await r.text().catch(() => '');
      console.warn(`[IG] профиль ${igsid}: HTTP ${r.status} ${t.slice(0, 120)}`);
      return null;
    }
    const b = await r.json();
    return {
      username: b.username || null,
      fullName: b.name || null,
      avatarUrl: b.profile_pic || null,
    };
  } catch (e) {
    // Причину пишем: «ник не подтянулся» без объяснения выглядит как
    // отказ Meta, хотя чаще это сеть или отсутствующий прокси.
    console.warn(`[IG] профиль ${igsid} не получен:`, e.message);
    return null;
  }
}

export function webhookStatus() {
  return {
    verify_token_set: !!VERIFY_TOKEN,
    app_secret_set: !!APP_SECRET,
    company_id_set: !!COMPANY_ID,
  };
}
