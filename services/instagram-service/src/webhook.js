// Приём сообщений Direct через webhook и ответ по шаблонам.
//
// Поток: Meta шлёт уведомление → проверяем подпись → сохраняем в БД →
// ставим в очередь диалога → после паузы в переписке спрашиваем у
// ассистента ответ на всю пачку → отправляем готовый шаблон или оставляем
// черновик администратору.
//
// Классификацию делает salon-service, а не этот сервис: шаблоны и журнал
// живут там, и вторая копия логики разошлась бы с первой при первой же
// правке. Сюда возвращается уже готовое решение.
import { upsertThread, saveMessages, saveDraft, clearDraft, findClientByPhone, linkThreadToClient, threadHasName, threadUsername, markBot } from './store.js';
import { sendMessage, fetchProfile } from './graph.js';
import { autoReplyAllowed } from './auto-reply-policy.js';
import { prepareWelcome, combineWelcome, topicStillEnabled } from './welcome.js';
import { persistScenarioPart, confirmScenarioDelivery } from './scenario-delivery.js';
import { sendParts } from './parts.js';
import { unsafeReply } from './reply-safety.js';
import { createThreadQueue, joinTexts } from './queue.js';

const SALON_URL = process.env.SALON_SERVICE_URL || 'http://salon-service:3002';
const INTERNAL_TOKEN = process.env.INTERNAL_TOKEN || '';
// Автоответ по умолчанию выключен: клиника — медицинские услуги, и
// включение «бот отвечает сам» должно быть осознанным решением владельца,
// а не следствием выката. Даже при true отправляются только темы, у
// которых в шаблоне отдельно разрешена автоотправка.
const AUTOREPLY = process.env.INSTAGRAM_AUTOREPLY === 'true';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const rnd = (a, b) => Math.floor(a + Math.random() * (b - a));

// Телефон из текста — единственный автоматический способ связать диалог
// Instagram с карточкой клиента: у собеседника нет номера, он может
// написать его сам.
function phoneFrom(text) {
  const m = String(text || '').match(/(?:\+?7|8)[\s\-()]*\d{3}[\s\-()]*\d{3}[\s\-()]*\d{2}[\s\-()]*\d{2}/);
  if (!m) return null;
  let d = m[0].replace(/[^0-9]/g, '');
  if (d.length === 11 && d.startsWith('8')) d = '7' + d.slice(1);
  return d.length === 11 ? d : null;
}

/** Уведомить менеджера о вложении без текста. */
async function notifyMedia(threadId, clientName, kind) {
  try {
    const r = await fetch(`${SALON_URL}/api/salons/ai/notify-media`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${INTERNAL_TOKEN}`,
      },
      body: JSON.stringify({
        thread_id: threadId, channel: 'instagram',
        client_name: clientName, kind: kind || 'media',
      }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!r.ok) {
      const t = await r.text().catch(() => '');
      console.warn(`[IG] уведомление о вложении не ушло: HTTP ${r.status} ${t.slice(0, 120)}`);
    }
  } catch (e) {
    // Сбой уведомления не должен ронять обработку входящего: сообщение
    // и файл уже сохранены.
    console.warn('[IG] уведомление о вложении не ушло:', e.message);
  }
}

/**
 * Позвать человека, когда готовый ответ клиенту доставить не удалось.
 *
 * Черновик сам по себе — не доставка: он лежит в переписке, пока туда не
 * зайдут, а снимается первым же действием администратора и исчезает без
 * следа. Клиент в это время ждёт ответа, которого уже никогда не будет, и
 * узнать об этом по базе нельзя. Поэтому недоставленный ответ обязан
 * поднимать уведомление наружу, в Telegram.
 */
async function notifyUndelivered(threadId, clientName, reason, draft) {
  try {
    const r = await fetch(`${SALON_URL}/api/salons/ai/notify-media`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${INTERNAL_TOKEN}`,
      },
      body: JSON.stringify({
        thread_id: threadId, channel: 'instagram',
        client_name: clientName,
        kind: 'undelivered',
        reason, draft,
      }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!r.ok) {
      const t = await r.text().catch(() => '');
      console.warn(`[IG] уведомление о недоставке не ушло: HTTP ${r.status} ${t.slice(0, 120)}`);
    }
  } catch (e) {
    console.warn('[IG] уведомление о недоставке не ушло:', e.message);
  }
}

/** Спросить у ассистента, что ответить. */
async function askAssistant(text, threadId, clientName, scenarioOnly = false, welcomeIds) {
  try {
    const r = await fetch(`${SALON_URL}/api/salons/ai/reply`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        // Внутренний токен: сервис ходит к сервису, пользовательского JWT
        // здесь нет и быть не может.
        Authorization: `Bearer ${INTERNAL_TOKEN}`,
      },
      body: JSON.stringify({ text, thread_id: threadId, channel: 'instagram', client_name: clientName,
        ...(scenarioOnly ? { scenario_only: true } : {}), welcome_ids: welcomeIds }),
      // 60 с, а не 25: классификатор при сетевом сбое делает до трёх
      // попыток (мост до TypeSafe моргает), и на это у него свой бюджет
      // в 50 с. Прежние 25 с обрывали запрос снаружи посреди второй
      // попытки — повтор не успевал дать результата, а клиент оставался
      // без ответа. Webhook от этого не страдает: Meta уже получила 200,
      // обработка идёт отдельно от ответа ей.
      signal: AbortSignal.timeout(60_000),
    });
    if (!r.ok) {
      const body = await r.text().catch(() => '');
      return { ok: false, reason: `ассистент ответил ${r.status}: ${body.slice(0, 160)}` };
    }
    return await r.json();
  } catch (e) {
    // Недоступность ассистента не должна приводить к молчанию: сообщение
    // уже сохранено, администратор увидит его в переписке.
    return { ok: false, reason: `ассистент недоступен: ${e.message}` };
  }
}

/** Подтвердить ассистенту, что вступление реально ушло клиенту. */
async function confirmIntro(threadId, introKey) {
  try {
    await fetch(`${SALON_URL}/api/salons/ai/intro-sent`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${INTERNAL_TOKEN}`,
      },
      body: JSON.stringify({ thread_id: threadId, channel: 'instagram', intro_key: introKey }),
      signal: AbortSignal.timeout(15_000),
    });
  } catch (e) {
    // Не подтвердили — вступление уйдёт второй раз на следующем сообщении
    // про ноги. Это неприятно, но лучше, чем не отправить вовсе.
    console.warn('[IG] отметка о вступлении не сохранена:', e.message);
  }
}

/**
 * Обработать разобранные сообщения из одного уведомления.
 *
 * Возвращает краткую сводку — она уходит в лог, а не клиенту: Meta ждёт
 * от webhook только 200, и любая задержка здесь приводит к повторной
 * доставке того же события.
 */
export async function handleMessages(items, receivedAt = Date.now()) {
  const stats = { saved: 0, queued: 0, drafts: 0, skipped: 0 };

  for (const it of items) {
    const archive = it.missingTimestamp || receivedAt - it.at > 300_000;
    const hasMedia = !!it.mediaUrl || ['image', 'audio', 'video', 'file', 'voice', 'media'].includes(it.type);
    const preview = it.text || (hasMedia ? '[вложение]' : null);
    // До решения ON CONFLICT создаём только сам диалог (FK), без превью.
    const clientId = await upsertThread({ thread_id: it.threadId });
    const res = await saveMessages(it.threadId, [{
      from_me: it.fromMe,
      mid: it.mid,
      archive,
      body: it.text,
      // Без времени и MID ключ не должен зависеть от минуты повтора.
      stamp: it.missingTimestamp ? null : it.at.toISOString(),
      has_media: hasMedia,
      media_kind: it.type,
      // Ссылка на файл: store скачает его сразу. Ссылки Meta живут часы,
      // поэтому отложенная загрузка «при открытии в админке» не работает.
      media_url: it.mediaUrl || null,
    }], clientId);
    stats.saved += res.saved;

    if (!res.saved) continue;
    if (archive) {
      if (!it.missingTimestamp) await upsertThread({
        thread_id: it.threadId, last_at: it.at,
        last_body: preview,
      });
      stats.skipped++;
      continue;
    }

    // Ник собеседника: webhook его не присылает, только IGSID, и в списке
    // диалогов строка выглядит как «без имени». Запрашиваем профиль, но
    // ТОЛЬКО если ника ещё нет — иначе лишний вызов к Meta на каждое
    // сообщение в активной переписке.
    //
    // Для исходящих запрашиваем тоже: администратор часто пишет первым из
    // приложения Instagram (ответ на сторис, комментарий), входящего в таком
    // диалоге ещё не было — и без этого он навсегда оставался «без имени».
    // threadId здесь всегда собеседник: у эха это recipient, см. parseWebhook.
    let profile = null;
    if (!(await threadHasName(it.threadId))) {
      profile = await fetchProfile(it.threadId);
      if (profile?.username) {
        console.log(`[IG] диалог ${it.threadId} = @${profile.username}`);
      }
    }

    // Эхо собственных сообщений сохраняем в историю, но не отвечаем:
    // иначе бот ответит сам себе, а при автоотправке — зациклится.
    await upsertThread({
      thread_id: it.threadId,
      unread: it.fromMe ? 0 : 1,
      last_body: preview,
      last_at: it.at,
      username: profile?.username ?? null,
      full_name: profile?.fullName ?? null,
      avatar_url: profile?.avatarUrl ?? null,
    });

    if (it.fromMe) continue;

    // Вне списка обычный расчёт по-прежнему запрещён. Вложение ждёт
    // вместе с текстом: у всей пачки один кандидат на приветствие.
    const scenarioOnly = !(await autoReplyAllowed(it.threadId));
    const inbound = !it.missingTimestamp && !it.unsupported && res.inbound;

    // Связывание по номеру из текста.
    if (!scenarioOnly && !clientId && it.text) {
      const digits = phoneFrom(it.text);
      if (digits) {
        const c = await findClientByPhone(digits);
        if (c) {
          await linkThreadToClient(it.threadId, c.id);
          console.log(`[IG] диалог ${it.threadId} связан с клиентом ${c.full_name}`);
        }
      }
    }

    // Вложение без текста классифицировать нечем — такое всегда человеку.
    // Но уведомить менеджера обязаны: иначе присланное фото зоны остаётся
    // незамеченным до тех пор, пока кто-нибудь не откроет CRM. Классификатор
    // не зовём (ему нечего разбирать), шлём уведомление напрямую.
    if (!it.text) {
      if (AUTOREPLY && inbound && (it.mediaUrl || ['image','audio','video','file','voice'].includes(it.type))) {
        replyQueue.push(it.threadId, { text: '', clientId, scenarioOnly, inbound });
        stats.queued++;
      }
      if (scenarioOnly) { stats.skipped++; continue; }
      await saveDraft(it.threadId, null, false);
      stats.drafts++;
      const whoMedia = profile?.username || await threadUsername(it.threadId);
      void notifyMedia(it.threadId, whoMedia ? '@' + whoMedia : null, it.type);
      continue;
    }

    // Ник передаём обязательно: без него уведомление менеджеру приходит
    // с голым идентификатором вида #1444632931106388, по которому нельзя
    // понять, кто написал, и приходится искать диалог в CRM вручную.
    const who = profile?.username || await threadUsername(it.threadId);
    // Ответ готовится не сразу, а по пачке: клиент часто пишет несколькими
    // сообщениями подряд, и отвечать надо на всё написанное, а не на первую
    // реплику (см. queue.js).
    replyQueue.push(it.threadId, { text: it.text, who: who ? '@' + who : null, clientId, scenarioOnly, inbound });
    stats.queued++;
  }

  return stats;
}

// Пауза после ПОСЛЕДНЕГО сообщения клиента перед ответом. Заменяет прежнюю
// случайную паузу 4–12 с перед отправкой: мгновенный ответ по-прежнему не
// уходит, но теперь за время паузы собирается вся пачка, а не отправляется
// ответ на уже устаревшую реплику.
const REPLY_DELAY_MS = Number(process.env.INSTAGRAM_REPLY_DELAY_MS || 7000);
const REPLY_JITTER_MS = Number(process.env.INSTAGRAM_REPLY_JITTER_MS || 4000);

const replyQueue = createThreadQueue({
  delayMs: REPLY_DELAY_MS,
  jitterMs: REPLY_JITTER_MS,
  handle: answerBatch,
  onError: (e, threadId) => console.error(`[IG][ии] ${threadId}: ответ на пачку не собран:`, e.message),
});

/** Сколько диалогов ждут ответа ассистента (для /health). */
export function replyQueueSize() {
  return replyQueue.size();
}

/**
 * Ответить на пачку сообщений одного диалога.
 *
 * Вызывается очередью строго по одной пачке на диалог: следующая ждёт, пока
 * эта не отправлена и не записана, поэтому ассистент всегда видит актуальное
 * состояние опроса и уже доставленные ответы.
 */
async function answerBatch(threadId, batch) {
  const text = joinTexts(batch.map(b => b.text));
  const last = batch.findLast(b => b.text) || batch.at(-1);
  const { who, clientId } = last;
  if (batch.length > 1) console.log(`[IG][ии] ${threadId}: пачка из ${batch.length} сообщ.`);

  const scenarioOnly = batch.some(b => b.scenarioOnly) || !(await autoReplyAllowed(threadId));
  // Без подтверждения Meta не передаём разрешение даже встроенному приветствию сценария.
  const prepared = AUTOREPLY && await prepareWelcome(threadId, batch);
  const ids = prepared ? batch.map(b => b.inbound) : undefined;
  const d = text ? await askAssistant(text, threadId, who, scenarioOnly, ids) : { ok: true, action: 'skipped' };
  if (!d.ok) {
    console.warn(`[IG][ии] ${threadId}: ${d.reason}`);
    return;
  }

  const welcome = !d.scenario_delivery && prepared;
  if (!welcome && d.topic === 'greeting' && d.action === 'sent') return;
  const greetingOnly = welcome && d.reply === welcome.body && !d.reply_parts?.length;
  const prefix = welcome && !greetingOnly && !scenarioOnly && d.action === 'sent'
    && combineWelcome(d, welcome.body) ? welcome : null;
  if (welcome && !prefix) {
    if (d.action === 'draft' && d.reply) await saveDraft(threadId, d.reply, false);
    const sent = await sendMessage(threadId, welcome.body, { welcome });
    if (sent.ok && sent.messageId) {
      await persistScenarioPart(threadId, { type: 'text', text: welcome.body }, sent.messageId, clientId);
    }
    if (greetingOnly || scenarioOnly || d.action !== 'sent') return;
  }
  if (d.action === 'skipped') return;

  // Не начинаем вступление, если уже известен запрет на следующую часть.
  const partsText = Array.isArray(d.reply_parts) ? d.reply_parts.flatMap(p => p.type === 'text' ? [p.text] : []) : [];
  if (!d.scenario_delivery && await unsafeReply([...partsText, d.reply].filter(Boolean).join('\n'), d.topic)) return;

  if (d.scenario_delivery) {
    // Dedicated configured flow: no legacy intro/state write, and no success
    // callback until every accepted part is persisted with a provider id.
    if (!AUTOREPLY || d.action !== 'sent' || !d.reply_in_parts
        || !Array.isArray(d.reply_parts) || !d.reply_parts.length) return;
    const result = await sendParts(threadId, d.reply_parts, clientId,
      { scenario: { permit: d.scenario_delivery.permit } });
    if (result.ok && result.sent === d.reply_parts.length) {
      const confirmed = await confirmScenarioDelivery(threadId, d.scenario_delivery.permit,
        d.reply_parts, result.provider_ids);
      if (confirmed) await clearDraft(threadId);
    } else {
      // Квитанция не должна исчезнуть вместе с ответом очереди при отказе БД.
      // Только разрешённые поля: raw error/part могут содержать текст и секреты.
      const receipts = (result.receipts || []).map(r => ({
        messageId: r.messageId, part_index: r.part_index, persisted: r.persisted === true,
      }));
      console.error(JSON.stringify({
        event: 'instagram_scenario_delivery_failed',
        company_id: process.env.DEFAULT_COMPANY_ID || null, thread_id: threadId,
        provider_ids: result.provider_ids || [], receipts,
        reason: receipts.some(r => !r.persisted) ? 'message_persistence_failed'
          : result.blocked ? 'transport_blocked' : 'scenario_send_incomplete',
      }));
    }
    return;
  }
  // A restricted compute response never promotes legacy action:'sent'.
  if (scenarioOnly) return;

  // Вступление с фотографиями зон (круговая липосакция ног). Ассистент отдаёт
  // его только вместе с отправляемым ответом и только при autosend шаблона,
  // поэтому для черновика частей нет. Общий выключатель канала тоже уважаем:
  // при INSTAGRAM_AUTOREPLY=false сервис не пишет клиенту ничего.
  const beforeSend = async () => (!welcome || await topicStillEnabled(d.topic)) && autoReplyAllowed(threadId);
  let introSent = false;
  if (AUTOREPLY && d.action === 'sent' && Array.isArray(d.reply_parts) && d.reply_parts.length) {
    if (!(await beforeSend())) return;
    const r = await sendParts(threadId, d.reply_parts, clientId, { beforeSend, prefix });
    // Подпись «Ассистент» на текстах вступления: иначе salon-service примет
    // их за ручные сообщения менеджера и бот заглушит сам себя.
    for (const p of d.reply_parts.slice(0, r.sent)) {
      if (p.type === 'text') {
        await markBot(threadId, p.text).catch(e => console.warn('[IG][ии] подпись вступления:', e.message));
      }
    }
    // Отмена политикой — не отказ Meta: не подтверждаем вступление и не
    // зовём менеджера ложным уведомлением о недоставке.
    if (r.blocked) return;
    if (r.sent) {
      // Отметку ставим только после фактической отправки: иначе при
      // отказе Meta диалог навсегда остался бы помеченным, и схемы зон
      // не ушли бы уже никогда.
      introSent = true;
      await confirmIntro(threadId, d.intro_key);
      console.log(`[IG][ии] вступление отправлено в ${threadId} (${r.sent} сообщ.)`);
    }
    if (!r.ok) {
      console.warn(`[IG][ии] вступление не ушло целиком в ${threadId}: ${r.error}`);
    }
    // Шаблон с фото: ответ целиком внутри частей, отдельным сообщением его
    // не шлём — иначе текст ушёл бы клиенту дважды.
    if (d.reply_in_parts) {
      if (r.ok) {
        await clearDraft(threadId);
        console.log(`[IG][ии] автоответ с фото отправлен в ${threadId} (тема ${d.topic}, ${r.sent} сообщ.)`);
      } else {
        // Ушло не всё — остаток не досылаем (бессмыслица без фото), а
        // зовём человека: черновик плюс Telegram, как у обычного ответа.
        if (d.reply) await saveDraft(threadId, d.reply, true);
        void notifyUndelivered(threadId, who, `ответ с фото не доставлен: ${r.error}`, d.reply);
      }
      return;
    }
  }

  if (d.action !== 'sent' || !AUTOREPLY) {
    if (d.reply) await saveDraft(threadId, d.reply, d.action === 'sent');
    return;
  }

  // Между вступлением и ответом — та же пауза, что внутри связки.
  if (introSent) await sleep(rnd(1500, 3500));
  if (!(await beforeSend())) return;
  const sent = await sendMessage(threadId, d.reply, { beforeSend, prefix: introSent ? null : prefix });
  if (sent.blocked) return;
  if (prefix && !introSent && sent.ok) {
    // HTTP 200 без provider MID не доказывает доставку и не снимает черновик.
    if (!sent.messageId) return;
    await persistScenarioPart(threadId, { type: 'text', text: d.reply }, sent.messageId, clientId);
    await clearDraft(threadId);
    return;
  }
  if (sent.ok) {
    await clearDraft(threadId);
    await saveMessages(threadId, [{
      from_me: true, body: d.reply, stamp: new Date().toISOString(),
    }], clientId);
    await markBot(threadId, d.reply).catch(e => console.warn('[IG][ии] подпись ответа:', e.message));
    console.log(`[IG][ии] автоответ отправлен в ${threadId} (тема ${d.topic})`);
  } else {
    // Не ушло — оставляем черновиком, иначе ответ просто потеряется.
    // Но черновик видит только тот, кто откроет CRM, и снимается он без
    // следа — поэтому зовём человека наружу, в Telegram.
    await saveDraft(threadId, d.reply, true);
    console.warn(`[IG][ии] автоответ не ушёл в ${threadId}: ${sent.error}`);
    void notifyUndelivered(threadId, who, `ответ не доставлен: ${sent.error}`, d.reply);
  }
}

export function autoreplyEnabled() {
  return AUTOREPLY;
}
