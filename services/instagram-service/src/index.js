import express from 'express';
import path from 'node:path';
import ig from './instagram.js';
import { Monitor } from './monitor.js';
import { authenticate, requireSend } from './auth.js';
import { manualDM, manualMedia, manualDraft, manualComment, manualLive, rejectUnsupportedManualProof } from './manual-request.js';
import { aiStatus, prepareReply } from './assistant.js';
import { verifySignature, verifyChallenge, parseWebhook, webhookStatus, sendMessage, fetchProfile, sendMediaMessage } from './graph.js';
import { handleMessages, autoreplyEnabled } from './webhook.js';
import {
  listThreads, listThreadMessages, listByClient, linkThreadToClient,
  newIncoming, unreadCount, markAuthor, authorName,
  saveMessages, upsertThread, saveDraft, clearDraft, getDraft, pendingDrafts,
  searchThreads, mediaOf, pool, saveOutgoingMedia, signMediaPath, signedMediaPath,
} from './store.js';
import { Campaign, PACES, spin, spinVariants, humanize } from './campaign.js';
import {
  parseCommentChanges, upsertComment, syncRecentComments, listComments,
  replyPublic, replyPrivate, setHidden, setStatus,
} from './comments.js';
import { sendParts, threadClientId } from './parts.js';

const PORT = Number(process.env.PORT || 3010);
// Публичный адрес CRM. Для ОТПРАВКИ вложений он больше не нужен — файл
// уходит телом запроса, потому что ссылочный способ у Instagram Login не
// работает. Остаётся для подписанных ссылок на просмотр файлов в админке.
const PUBLIC_BASE_URL = (process.env.PUBLIC_BASE_URL || '').replace(/\/+$/, '');
// Шаблоны ответов живут в salon-service — туда же ходим за текстом по коду.
const SALON_URL = process.env.SALON_SERVICE_URL || 'http://salon-service:3002';
const INTERNAL_TOKEN = process.env.INTERNAL_TOKEN || '';
const monitor = new Monitor(ig);
// Кампания отправляет через официальный API, а браузер держит запасным путём —
// тот же порядок, что в одиночной отправке /api/instagram/send.
const campaign = new Campaign(ig, sendMessage);
export const app = express();

// Webhook Meta ДО express.json(): подпись считается по сырым байтам тела,
// а распарсенный и заново сериализованный JSON даёт другую строку (порядок
// ключей, пробелы) и подпись никогда не сойдётся.
app.post('/api/instagram/webhook',
  express.raw({ type: '*/*', limit: '1mb' }),
  async (req, res) => {
    const receivedAt = Date.now();
    const sig = verifySignature(req.body, req.get('x-hub-signature-256'));
    if (!sig.ok) {
      console.warn('[IG][webhook] отклонён:', sig.reason);
      return res.sendStatus(403);
    }

    let body;
    try { body = JSON.parse(req.body.toString('utf8')); }
    catch { return res.sendStatus(400); }

    // Отвечаем Meta сразу: она ждёт 200 за секунды и при задержке шлёт
    // то же событие повторно. Разбор и ответ клиенту идут после ответа.
    res.sendStatus(200);

    // Комментарии к постам — своё поле вебхука (comments), отдельно от директа.
    const comments = parseCommentChanges(body);
    if (comments.length) {
      let added = 0;
      for (const c of comments) {
        added += await upsertComment(c).catch((e) => { console.error('[IG][комментарии] запись:', e.message); return 0; });
      }
      console.log(`[IG][комментарии] вебхук: ${comments.length}, новых ${added}`);
    }

    const items = parseWebhook(body);
    if (!items.length) {
      if (comments.length) return;
      // Молчание без следа выглядит как поломка: запрос дошёл, ответ 200,
      // в логах пусто. Пишем, ЧТО именно пришло, — обычно это событие
      // другого поля (live_comments, messaging_seen), на которое отвечать
      // не нужно.
      const fields = (body?.entry ?? [])
        .flatMap(e => [
          ...(e.messaging ? ['messaging'] : []),
          ...((e.changes ?? []).map(c => c.field)),
        ]);
      console.log('[IG][webhook] событие без сообщений, поля:',
        fields.length ? fields.join(', ') : 'нет');
      return;
    }
    try {
      const stats = await handleMessages(items, receivedAt);
      console.log('[IG][webhook]', JSON.stringify(stats));
    } catch (e) {
      console.error('[IG][webhook] обработка:', e.message);
    }
  });

// Подключение webhook: Meta дёргает GET с проверочным токеном и ждёт
// обратно значение hub.challenge открытым текстом.
app.get('/api/instagram/webhook', (req, res) => {
  const v = verifyChallenge(req.query);
  if (!v.ok) {
    console.warn('[IG][webhook] проверка не пройдена:', v.reason);
    return res.sendStatus(403);
  }
  return res.type('text/plain').send(v.challenge);
});

app.use(express.json({ limit: '1mb' }));

// ── Health ──
// Отдаём не только «порт жив», но и состояние сеанса: контейнер с мёртвым
// браузером не должен сутками показывать healthy (ровно это было с
// whatsapp-service). 503 ставим при аварии, но НЕ при login_required и
// checkpoint: это штатные состояния, ждущие человека, и перезапуск
// контейнера их не лечит — только добавит Instagram поводов для подозрений.
app.get('/health', (_req, res) => {
  const st = ig.getStatus();
  const broken = st.status === 'error' || st.status === 'disconnected';
  return res.status(broken ? 503 : 200).json({
    ok: !broken,
    service: 'instagram-service',
    session: st.status,
    ready: st.ready,
    account: st.account,
    needs_human: st.needs_human,
    last_error: st.last_error,
  });
});

// ── Живое окно ──
// Страница отдаётся без токена (открывается прямо в браузере), действия идут
// через /live/* . Нужна для входа в аккаунт и для снятия чекпоинта: это
// единственный способ отличить «ждём загрузки» от «требуется подтверждение»
// и что-то с этим сделать, не заходя на сервер.
app.get('/api/instagram/live', (_req, res) => {
  res.set('Content-Type', 'text/html; charset=utf-8');
  return res.send(`<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><title>Экран Instagram</title>
<style>
  body{margin:0;background:#000;color:#fafafa;font:14px system-ui,sans-serif}
  .bar{display:flex;gap:8px;align-items:center;padding:8px 12px;background:#121212;
    border-bottom:1px solid #262626;flex-wrap:wrap}
  .bar input{flex:1;min-width:200px;padding:7px 10px;border:1px solid #363636;
    border-radius:8px;background:#262626;color:#fafafa;font:inherit}
  .bar button{padding:7px 14px;border:0;border-radius:8px;background:#0095f6;
    color:#fff;font:inherit;cursor:pointer}
  .bar span{color:#a8a8a8;font-size:12px}
  #screen{display:block;margin:0 auto;cursor:crosshair;max-width:100%}
</style></head><body>
<div class="bar">
  <span id="st">подключение…</span>
  <input id="msg" placeholder="Текст — кликните в поле на экране, затем печатайте здесь">
  <button onclick="send(false)">Ввести</button>
  <button onclick="send(true)">Ввести + Enter</button>
</div>
<img id="screen" width="1280" height="900">
<script>
  const img = document.getElementById('screen');
  const st = document.getElementById('st');
  function authHeaders() {
    const token = localStorage.getItem('access_token');
    if (!token) throw new Error('Войдите в CRM, чтобы открыть экран Instagram');
    return { Authorization: 'Bearer ' + token };
  }
  async function action(path, body) {
    const r = await fetch('/api/instagram/live/' + path, {
      method: 'POST', headers: { ...authHeaders(), 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!r.ok) throw new Error('Действие запрещено (' + r.status + '): требуется право отправки сообщений');
    return r;
  }
  // Поток кадров опросом, а не видеострим: этого достаточно, чтобы видеть
  // происходящее и кликать, и не тянет лишних зависимостей.
  async function tick() {
    try {
      const r = await fetch('/api/instagram/live/frame?t=' + Date.now(), { headers: authHeaders() });
      if (r.ok) {
        const b = await r.blob();
        const old = img.src;
        img.src = URL.createObjectURL(b);
        if (old.startsWith('blob:')) URL.revokeObjectURL(old);
        st.textContent = 'живой экран · ' + new Date().toLocaleTimeString();
      } else { st.textContent = 'нет кадра (' + r.status + ')'; }
    } catch (e) { st.textContent = 'ошибка: ' + e.message; }
    setTimeout(tick, 1500);
  }
  img.addEventListener('click', async (e) => {
    const r = img.getBoundingClientRect();
    const x = Math.round((e.clientX - r.left) * (1280 / r.width));
    const y = Math.round((e.clientY - r.top) * (900 / r.height));
    try { await action('click', { x, y }); }
    catch (e) { st.textContent = e.message; }
  });
  async function send(enter) {
    const el = document.getElementById('msg');
    if (!el.value) return;
    const text = el.value;
    try {
      await action('type', { text, enter });
      if (el.value === text) el.value = '';
    } catch (e) { st.textContent = e.message; }
  }
  tick();
</script></body></html>`);
});

app.get('/api/instagram/live/frame', authenticate, async (_req, res) => {
  try {
    const b64 = await ig.screenshot();
    res.set('Content-Type', 'image/png');
    res.set('Cache-Control', 'no-store');
    return res.send(Buffer.from(b64, 'base64'));
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

app.post('/api/instagram/live/click', authenticate, requireSend, manualLive, async (req, res) => {
  try {
    const { x, y } = req.body || {};
    const result = await ig.clickAt(Number(x), Number(y), { context: req.manualContext });
    return res.status(result?.ok === false ? 409 : 200).json(result);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

app.post('/api/instagram/live/type', authenticate, requireSend, manualLive, async (req, res) => {
  try {
    const { text, enter } = req.body || {};
    const result = await ig.typeText(String(text || ''), !!enter, { context: req.manualContext });
    return res.status(result?.ok === false ? 409 : 200).json(result);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

app.post('/api/instagram/live/goto', authenticate, requireSend, manualLive, async (req, res) => {
  try {
    const result = await ig.gotoUrl(String(req.body?.url || ''), { context: req.manualContext });
    return res.status(result?.ok === false ? 409 : 200).json(result);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// Публичная отдача исходящего вложения по подписанной ссылке.
//
// ДО authenticate намеренно: файл забирает сервер Meta безымянным запросом,
// токена у него нет и быть не может. Доступ ограничен подписью с коротким
// сроком и только каталогом outbox — входящую переписку так не достать.
app.get('/api/instagram/public/:token', (req, res) => {
  const abs = signedMediaPath(req.params.token);
  if (!abs) return res.status(404).json({ error: 'ссылка недействительна или истекла' });
  return res.sendFile(abs);
});

// Всё остальное — только по внутреннему токену или JWT админа.
app.use('/api/instagram', authenticate, rejectUnsupportedManualProof);

// ── Состояние сеанса ──
app.get('/api/instagram/status', (_req, res) => res.json({
  ...ig.getStatus(),
  monitor: monitor.status(),
  ai: aiStatus(),
  // Официальный путь: готов ли приём webhook и включён ли автоответ.
  // Нужен, чтобы в админке отличать «браузерная сессия не поднята» от
  // «работаем через API, браузер не требуется».
  webhook: { ...webhookStatus(), autoreply: autoreplyEnabled() },
}));

// ── Вход переносом cookie ──
// Основной способ подключить аккаунт: пароль не передаётся и не хранится.
// Набор cookie снимается в браузере, где владелец уже вошёл.
app.post('/api/instagram/session/cookies', async (req, res) => {
  try {
    const cookies = req.body?.cookies;
    const r = await ig.importCookies(cookies);
    return res.json(r);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

// ── Диалоги ──
// Список диалогов. q — строка поиска: ищется в БАЗЕ, а не в отданной сотне,
// иначе существующий диалог на 215-м месте «не находится».
app.get('/api/instagram/threads', async (req, res) => {
  try {
    const limit = Math.min(Number(req.query.limit) || 100, 500);
    return res.json(await listThreads(limit, String(req.query.q || '')));
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

app.get('/api/instagram/threads/:id/messages', async (req, res) => {
  try {
    return res.json(await listThreadMessages(req.params.id, Number(req.query.limit) || 200));
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// Привязка диалога к карточке клиента. Автоматически связать Instagram с
// клиентом не по чему — у собеседника нет телефона, поэтому это ручное
// действие администратора (или срабатывание по номеру из переписки).
app.post('/api/instagram/threads/:id/link', async (req, res) => {
  try {
    const clientId = req.body?.client_id;
    if (!clientId) return res.status(400).json({ error: 'client_id обязателен' });
    return res.json(await linkThreadToClient(req.params.id, clientId));
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// ── Переписка в карточке клиента ──
app.get('/api/instagram/client/:id/messages', async (req, res) => {
  try {
    return res.json(await listByClient(req.params.id, Number(req.query.limit) || 200));
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// ── Уведомления ──
app.get('/api/instagram/incoming', async (req, res) => {
  try {
    const since = req.query.since ? new Date(String(req.query.since)) : new Date(Date.now() - 3600_000);
    return res.json({
      messages: await newIncoming(since, Number(req.query.limit) || 20),
      unread: await unreadCount(since),
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// ── Отправка ──
app.post('/api/instagram/send', requireSend, manualDM, async (req, res) => {
  const { thread_id: threadId, message } = req.body || {};
  if (!threadId || !message) {
    return res.status(400).json({ error: 'нужны thread_id и message' });
  }

  // Официальный API предпочтительнее браузера: мгновенно, без риска
  // чекпоинта и не требует живой сессии Chromium. Браузерный путь остаётся
  // запасным — он работает, пока Meta не одобрила Advanced Access.
  const viaApi = await sendMessage(threadId, message, { context: req.manualContext });
  if (viaApi.ok) {
    try {
      const clientId = await upsertThread({
        thread_id: threadId, unread: 0, last_body: message, last_at: new Date(),
      });
      await saveMessages(threadId, [{
        from_me: true, body: message, stamp: new Date().toISOString(),
      }], clientId);
      if (req.user?.id) {
        await markAuthor(threadId, message, {
          id: req.user.id, name: await authorName(req.user.id),
        });
      }
      await clearDraft(threadId);
    } catch (e) {
      console.error('[IG][send] запись в историю не удалась:', e.message);
    }
    return res.json({ ok: true, via: 'graph_api', message_id: viaApi.messageId });
  }

  // Токена нет — это штатная ситуация до подключения интеграции, идём
  // браузером. Любая другая ошибка API (истёк токен, окно 24 часов) —
  // настоящая, и подменять её браузерной попыткой нельзя: она тоже не
  // пройдёт, а администратор получит невнятное сообщение.
  const noToken = /токен Instagram не сохранён|не записан id аккаунта/.test(viaApi.error || '');
  if (!noToken) {
    return res.status(502).json({ error: viaApi.error, via: 'graph_api' });
  }

  try {
    const result = await ig.sendToThread(threadId, message, { context: req.manualContext });
    if (!result?.ok || result.test_mode) {
      return res.status(502).json({ ...result, ok: false, error: result?.error || result?.reason || 'Сообщение не отправлено' });
    }
    // Сразу дочитываем диалог: иначе отправленное появится в карточке только
    // со следующим обходом (до 15 минут), и администратор решит, что
    // сообщение не ушло.
    try {
      const after = await ig.readThread(threadId, 15);
      if (after?.items?.length) {
        const clientId = await upsertThread({
          thread_id: threadId,
          username: after.username,
          full_name: after.fullName,
          unread: 0,
          last_body: message,
          last_at: new Date(),
        });
        await saveMessages(threadId, after.items, clientId);
      }
      // Подпись автора: за одним аккаунтом работают посменно, и по истории
      // должно быть видно, кто что обещал клиенту. У внутреннего токена
      // автора нет — там пишет автоматика.
      if (req.user?.id) {
        await markAuthor(threadId, message, {
          id: req.user.id, name: await authorName(req.user.id),
        });
      }
      // Отправили вручную — черновик ИИ больше не актуален, иначе клиент
      // получит почти тот же текст вторым сообщением.
      await clearDraft(threadId);
    } catch (e) {
      // Сообщение уже ушло: неудача с дочитыванием — не повод отдавать
      // ошибку, монитор подхватит его следующим проходом.
      console.error('[IG][send] дочитывание не удалось:', e.message);
    }
    return res.json(result);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// Отправка вложения в Direct: админка шлёт файл сырым телом.
//
// Meta забирает медиа ТОЛЬКО по публичной ссылке — загрузить файл телом
// запроса к Graph API нельзя. Поэтому кладём на диск, отдаём Meta подписанный
// адрес, она скачивает сама.
app.post('/api/instagram/send-media', requireSend, express.raw({
  type: ['image/*', 'video/*', 'audio/*', 'application/octet-stream'],
  limit: '25mb', // предел Instagram на вложение в Direct
}), manualMedia, async (req, res) => {
  try {
    const threadId = String(req.query.thread_id || '').trim();
    if (!threadId) return res.status(400).json({ error: 'нужен thread_id' });

    const ct = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
    const ALLOWED = [
      'image/jpeg', 'image/png', 'image/webp',
      'video/mp4', 'video/quicktime',
      'audio/mpeg', 'audio/mp4',
    ];
    if (!ALLOWED.includes(ct)) {
      return res.status(415).json({
        error: 'unsupported_type',
        message: 'Поддерживаются JPG, PNG, WEBP, MP4, MOV, MP3',
      });
    }
    const buf = req.body;
    if (!Buffer.isBuffer(buf) || !buf.length) {
      return res.status(400).json({ error: 'empty_body', message: 'Файл не получен' });
    }

    const saved = await saveOutgoingMedia(buf, ct);

    const kind = ct.startsWith('video') ? 'video' : (ct.startsWith('audio') ? 'audio' : 'image');
    // Файл уходит телом запроса, а не публичной ссылкой: ссылочный способ
    // у подключения через Instagram Login не работает вовсе — Meta
    // отвечает «Upload failed», не присылая ни одного запроса за файлом.
    // Кэш id здесь не нужен: вложение администратора отправляется однажды.
    const r = await sendMediaMessage(threadId,
      { buf, mime: ct, name: path.basename(saved.rel) }, kind, { context: req.manualContext });
    if (!r.ok) return res.status(502).json({ error: r.error });

    // В историю пишем сразу: иначе администратор не увидит отправленное до
    // следующего входящего и решит, что фото не ушло.
    try {
      const clientId = await upsertThread({
        thread_id: threadId, unread: 0, last_body: '[вложение]', last_at: new Date(),
      });
      await saveMessages(threadId, [{
        from_me: true, body: '', stamp: new Date().toISOString(),
        has_media: true, media_kind: kind,
        // Файл уже у нас — перекачивать его из Meta незачем.
        local_media: { rel: saved.rel, mime: saved.mime, size: saved.size },
      }], clientId);
      if (req.user?.id) {
        await markAuthor(threadId, '', { id: req.user.id, name: await authorName(req.user.id) });
      }
    } catch (e) {
      console.error('[IG][send-media] запись в историю не удалась:', e.message);
    }

    console.log(`[IG] вложение отправлено в ${threadId} (${kind}, ${Math.round(saved.size / 1024)} КБ)`);
    return res.json({ ok: true, message_id: r.messageId });
  } catch (e) {
    console.error('[IG][send-media]', e.message);
    return res.status(500).json({ error: e.message });
  }
});

// Быстрый шаблон по коду: менеджер пишет в поле ответа «000» вместо того,
// чтобы набирать текст заново.
//
// Отправка идёт ЗДЕСЬ, а не подстановкой текста во фронте, потому что у
// части шаблонов в теле есть фотографии (схемы зон): текстом их не
// подставишь, а отправлять приходится несколькими сообщениями подряд.
app.post('/api/instagram/send-shortcut', requireSend, manualDM, async (req, res) => {
  try {
    const threadId = String(req.body?.thread_id || '').trim();
    const code = String(req.body?.code || '').trim();
    if (!threadId) return res.status(400).json({ error: 'нужен thread_id' });
    if (!/^[0-9]{1,8}$/.test(code)) return res.status(400).json({ error: 'код шаблона — только цифры' });

    const r = await fetch(`${SALON_URL}/api/salons/ai/shortcut/${code}`, {
      headers: { Authorization: `Bearer ${INTERNAL_TOKEN}` },
      signal: AbortSignal.timeout(20_000),
    });
    const tpl = await r.json().catch(() => ({}));
    if (!r.ok) {
      return res.status(r.status === 404 ? 404 : 502)
        .json({ error: tpl?.message || tpl?.error || `шаблон ${code} недоступен` });
    }
    // Заготовка без текста: отправлять «(текст не заполнен)» клиенту нельзя,
    // и промолчать тоже — менеджер должен понять, почему ничего не ушло.
    if (tpl.filled === false) {
      return res.status(409).json({
        error: `Шаблон «${tpl.title}» ещё не заполнен — впишите текст в Настройках → Ассистент`,
        code: 'template_empty',
      });
    }
    if (!Array.isArray(tpl.parts) || !tpl.parts.length) {
      return res.status(409).json({ error: `Шаблон «${tpl.title}» пуст` });
    }

    const clientId = await threadClientId(threadId);
    const sent = await sendParts(threadId, tpl.parts, clientId, { context: req.manualContext });
    if (!sent.ok) {
      return res.status(502).json({ error: sent.error, sent: sent.sent, title: tpl.title });
    }

    // Подпись автора ставим на первую текстовую часть: за одним аккаунтом
    // работают посменно, и по истории должно быть видно, кто отвечал.
    const firstText = tpl.parts.find(p => p.type === 'text')?.text;
    if (req.user?.id && firstText) {
      await markAuthor(threadId, firstText, { id: req.user.id, name: await authorName(req.user.id) })
        .catch(e => console.warn('[IG][шаблон] автор не записан:', e.message));
    }
    // Отправили вручную — черновик ИИ больше не актуален.
    await clearDraft(threadId).catch(() => {});

    console.log(`[IG] шаблон «${tpl.title}» (код ${code}) отправлен в ${threadId}: ${sent.sent} сообщ.`);
    return res.json({ ok: true, title: tpl.title, sent: sent.sent, images: tpl.images });
  } catch (e) {
    console.error('[IG][send-shortcut]', e.message);
    return res.status(500).json({ error: e.message });
  }
});

// Файл вложения: просмотр в карточке и сохранение в архив.
//
// Отдаём с диска, а не редиректом на Meta: ссылки Instagram живут часы, и
// через сутки архив превратился бы в набор битых картинок.
app.get('/api/instagram/media/:igId', async (req, res) => {
  try {
    const m = await mediaOf(req.params.igId);
    if (!m) return res.status(404).json({ error: 'вложение не найдено' });
    if (m.mime) res.type(m.mime);
    // inline — чтобы фото открывалось в браузере; «Сохранить как…» всё равно
    // доступно. download=1 просит принудительное скачивание.
    const dl = req.query.download === '1';
    res.setHeader('Content-Disposition',
      `${dl ? 'attachment' : 'inline'}; filename="${encodeURIComponent(m.name || 'file')}"`);
    return res.sendFile(m.abs);
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
});

// Догрузить имена диалогов, оставшихся «без имени».
//
// Нужно для переписок, заведённых раньше, чем сервис научился запрашивать
// профиль у исходящих: администратор писал первым из приложения Instagram,
// и ник взять было неоткуда.
app.post('/api/instagram/threads/resolve-names', async (req, res) => {
  try {
    const limit = Math.min(Number(req.body?.limit) || 50, 200);
    const { rows } = await pool.query(
      `SELECT thread_id FROM instagram.threads
        WHERE (username IS NULL OR username = '')
        ORDER BY created_at DESC LIMIT $1`,
      [limit],
    );

    let found = 0;
    const failed = [];
    for (const r of rows) {
      const p = await fetchProfile(r.thread_id);
      if (p?.username || p?.fullName) {
        await upsertThread({
          thread_id: r.thread_id,
          username: p.username ?? null,
          full_name: p.fullName ?? null,
          avatar: p.avatarUrl ?? null,
          unread: null,
        });
        found++;
      } else {
        failed.push(r.thread_id);
      }
      // Пауза между запросами: серия обращений к Graph API подряд упирается
      // в лимит, и остаток пачки вернулся бы пустым.
      await new Promise(s => setTimeout(s, 300));
    }
    console.log(`[IG] догрузка имён: обработано ${rows.length}, определено ${found}`);
    return res.json({ checked: rows.length, found, unresolved: failed.length });
  } catch (e) {
    console.error('[IG] догрузка имён:', e.message);
    return res.status(500).json({ error: e.message });
  }
});

// ── Ручная кампания в Direct ──

// Поиск получателей по переписке. Условия приходят списком, каждое обязательно;
// варианты внутри условия — через «|».
app.post('/api/instagram/search', async (req, res) => {
  try {
    const { terms, only_incoming: onlyIncoming, limit, from, to } = req.body || {};
    const okDate = (v) => (v && !Number.isNaN(new Date(v).getTime()) ? new Date(v).toISOString() : null);
    if (!Array.isArray(terms) || !terms.length) {
      return res.status(400).json({ error: 'нужен массив terms' });
    }
    const rows = await searchThreads({
      terms,
      onlyIncoming: onlyIncoming !== false,
      limit: Math.min(Number(limit) || 300, 500),
      from: okDate(from),
      to: okDate(to),
    });
    res.json({ total: rows.length, threads: rows });
  } catch (e) {
    console.error('[IG][поиск]', e.message);
    res.status(500).json({ error: e.message });
  }
});

app.get('/api/instagram/campaign/paces', (_req, res) => {
  res.json(Object.entries(PACES).map(([key, p]) => ({
    key,
    label: p.label,
    daily_limit: p.dailyLimit,
    delay_min_sec: Math.round(p.minDelayMs / 1000),
    delay_max_sec: Math.round(p.maxDelayMs / 1000),
    batch_size: p.batchSize,
  })));
});

app.post('/api/instagram/campaign/start', requireSend, async (req, res) => {
  const { recipients, message, pace } = req.body || {};
  const r = campaign.start(recipients, message, pace, req.user || null);
  if (!r.ok) return res.status(400).json(r);
  res.status(202).json(r);
});

app.get('/api/instagram/campaign/status', (_req, res) => res.json(campaign.status()));

// Предпросмотр: показывает администратору несколько готовых вариантов
// текста и общее число комбинаций. Без этого шаблон с {a|b} пишется
// вслепую — опечатку в скобках видно только по уже отправленным людям.
app.post('/api/instagram/campaign/preview', (req, res) => {
  const text = String(req.body?.message || '');
  if (!text.trim()) return res.status(400).json({ error: 'пустой текст' });
  const samples = Array.from({ length: 5 }, () => humanize(spin(text)).trim());
  res.json({ variants: spinVariants(text), samples });
});

app.post('/api/instagram/campaign/stop', (_req, res) => {
  const r = campaign.stop();
  if (!r.ok) return res.status(409).json(r);
  res.json({ ok: true });
});

// ── ИИ-ответчик ──

// Очередь черновиков на проверку администратором.
// ── Комментарии к постам ──
const who = async req => (req.user?.id ? (await authorName(req.user.id).catch(() => null)) || 'сотрудник' : null);
app.get('/api/instagram/comments', async (req, res) => {
  try { return res.json(await listComments({ status: req.query.status || 'new', limit: req.query.limit, before: req.query.before })); }
  catch (e) { return res.status(500).json({ error: e.message }); }
});
app.post('/api/instagram/comments/sync', async (_req, res) => {
  try { return res.json(await syncRecentComments()); }
  catch (e) { return res.status(500).json({ error: e.message }); }
});
app.post('/api/instagram/comments/:id/reply', requireSend, manualComment, async (req, res) => {
  const r = await replyPublic(req.params.id, req.body?.text, await who(req), { context: req.manualContext }).catch(e => ({ ok: false, error: e.message }));
  return res.status(r.ok ? 200 : 502).json(r);
});
app.post('/api/instagram/comments/:id/private', requireSend, manualComment, async (req, res) => {
  const r = await replyPrivate(req.params.id, req.body?.text, await who(req), { context: req.manualContext }).catch(e => ({ ok: false, error: e.message }));
  return res.status(r.ok ? 200 : 502).json(r);
});
app.post('/api/instagram/comments/:id/hide', requireSend, async (req, res) => {
  const r = await setHidden(req.params.id, req.body?.hide !== false, await who(req)).catch(e => ({ ok: false, error: e.message }));
  return res.status(r.ok ? 200 : 502).json(r);
});
app.post('/api/instagram/comments/:id/status', async (req, res) => {
  const r = await setStatus(req.params.id, String(req.body?.status || ''), await who(req)).catch(e => ({ ok: false, error: e.message }));
  return res.status(r.ok ? 200 : 400).json(r);
});

app.get('/api/instagram/drafts', async (_req, res) => {
  try {
    return res.json(await pendingDrafts());
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// Сгенерировать черновик для диалога вручную — кнопка «предложить ответ».
app.post('/api/instagram/threads/:id/draft', async (req, res) => {
  try {
    const history = await listThreadMessages(req.params.id, 20);
    const r = await prepareReply(history);
    if (!r.ok) return res.status(400).json({ error: r.reason });
    await saveDraft(req.params.id, r.draft, !!r.safe);
    return res.json({ draft: r.draft, safe: r.safe });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

app.delete('/api/instagram/threads/:id/draft', async (req, res) => {
  try {
    // Снятие черновика логируем: иначе неотправленный ответ ассистента
    // исчезает бесследно — в базе пусто, исходящего нет, и восстановить,
    // что ответ вообще существовал, нельзя. Именно так потерялся ответ о
    // цене в живом диалоге, и разбор занял полдня.
    const stored = await getDraft(req.params.id).catch(() => null);
    await clearDraft(req.params.id);
    console.log(`[IG][черновик] отклонён в ${req.params.id}`
      + (req.user?.id ? ` пользователем ${req.user.id}` : ' (без пользователя)')
      + `: ${JSON.stringify((stored?.ai_draft || '').slice(0, 80))}`);
    return res.json({ ok: true });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// Отправить черновик (возможно отредактированный администратором).
app.post('/api/instagram/threads/:id/draft/send', requireSend, manualDraft, async (req, res) => {
  try {
    const threadId = req.params.id;
    const stored = await getDraft(threadId);
    const text = String(req.body?.message || stored?.ai_draft || '').trim();
    if (!text) return res.status(400).json({ error: 'черновик пуст' });

    // Через официальный API, как и обычная отправка. Браузерный путь здесь
    // был миной: при INSTAGRAM_TEST_MODE=true его заглушка возвращает
    // {ok:true} НЕ отправив ничего, а дальше черновик стирался — ответ
    // пропадал молча, и в базе не оставалось следа, что он вообще был.
    const viaApi = await sendMessage(threadId, text, { context: req.manualContext });
    const noToken = /токен Instagram не сохранён|не записан id аккаунта/.test(viaApi.error || '');
    let result;
    if (viaApi.ok) {
      result = { ok: true, via: 'graph_api', message_id: viaApi.messageId };
    } else if (!noToken) {
      // Черновик НЕ снимаем: ответ ещё не доставлен, и снятие потеряло бы
      // его насовсем.
      console.warn(`[IG][черновик] отправка не удалась в ${threadId}: ${viaApi.error} — черновик сохранён`);
      return res.status(502).json({ error: viaApi.error, via: 'graph_api' });
    } else {
      result = await ig.sendToThread(threadId, text, { context: req.manualContext });
      if (!result?.ok || result.test_mode) {
        console.warn(`[IG][черновик] браузер не подтвердил отправку в ${threadId}, черновик сохранён`);
        return res.status(result?.test_mode ? 503 : 502).json({
          error: result?.error || result?.reason || 'Сообщение не отправлено — черновик сохранён',
        });
      }
    }

    try {
      const clientId = await upsertThread({
        thread_id: threadId, unread: 0, last_body: text, last_at: new Date(),
      });
      await saveMessages(threadId, [{
        from_me: true, body: text, stamp: new Date().toISOString(),
      }], clientId);
    } catch (e) {
      console.error('[IG][черновик] запись в историю не удалась:', e.message);
    }
    // Снимаем ТОЛЬКО после подтверждённой отправки.
    await clearDraft(threadId);
    if (req.user?.id) {
      await markAuthor(threadId, text, {
        id: req.user.id, name: await authorName(req.user.id),
      });
    }
    console.log(`[IG][черновик] отправлен в ${threadId}`
      + (req.user?.id ? ` пользователем ${req.user.id}` : ''));
    return res.json(result);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// ── Монитор ──
app.post('/api/instagram/monitor/run', async (_req, res) => {
  try {
    await monitor.fullPass();
    return res.json(monitor.status());
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

app.post('/api/instagram/monitor/start', (_req, res) => res.json(monitor.start()));
app.post('/api/instagram/monitor/stop', (_req, res) => res.json(monitor.stop()));
app.get('/api/instagram/monitor/status', (_req, res) => res.json(monitor.status()));

// ── Перезапуск сеанса ──
app.post('/api/instagram/restart', async (_req, res) => {
  try {
    return res.json(await ig.restart());
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// Не роняем процесс из-за необработанных ошибок в фоновых задачах
// (puppeteer, сеть): сервис должен пережить сбой одного прохода.
//
// Но ошибки запуска гасить нельзя. Без этой проверки EADDRINUSE попадал сюда
// же, и контейнер оставался «живым» процессом без слушателя: healthcheck
// стучался в закрытый порт, docker перезапускал контейнер по кругу, а в
// логе была одна строка, не похожая на фатальную. Падаем сразу и явно.
const FATAL_STARTUP = new Set(['EADDRINUSE', 'EACCES', 'EADDRNOTAVAIL']);
process.on('unhandledRejection', (reason) => {
  console.error('[IG] unhandledRejection:', reason?.message || reason);
});
process.on('uncaughtException', (err) => {
  if (FATAL_STARTUP.has(err?.code)) {
    console.error(`[IG] FATAL: не удалось занять порт ${PORT} (${err.code})`);
    process.exit(1);
  }
  console.error('[IG] uncaughtException:', err?.message || err);
});

app.listen(PORT, () => {
  console.log(`[instagram-service] слушает :${PORT}`);

  // Громкое предупреждение, когда сняты оба предохранителя: боевой режим с
  // пустым белым списком означает, что любой вызов отправки уйдёт реальному
  // человеку. Сервис при этом работает — решение за владельцем, но «я не
  // знал» быть не должно.
  const testMode = process.env.INSTAGRAM_TEST_MODE === 'true';
  const allow = (process.env.INSTAGRAM_ALLOWLIST || '').trim();
  if (!testMode && !allow) {
    console.warn('[IG] ВНИМАНИЕ: INSTAGRAM_TEST_MODE=false и INSTAGRAM_ALLOWLIST пуст — '
      + 'отправка разрешена кому угодно. Задайте список, пока проверяете.');
  }
  if (process.env.INSTAGRAM_AI_AUTOSEND === 'true') {
    console.warn('[IG] ВНИМАНИЕ: автоотправка ответов ИИ ВКЛЮЧЕНА — '
      + 'сообщения клиентам уходят без проверки администратором.');
  }

  ig.initialize().catch(err => console.error('[IG] ошибка инициализации:', err.message));

  // Обход комментариев последних постов: догоняет то, что не пришло вебхуком
  // (основной путь — подписка на поле comments, включена 08.11.2026).
  // 0 — выключить. Первый проход через минуту после старта, чтобы не мешать
  // разогреву сервиса.
  const commentsEvery = Number(process.env.INSTAGRAM_COMMENTS_SYNC_MS ?? 900_000);
  if (commentsEvery > 0) {
    const run = async () => {
      const r = await syncRecentComments().catch(e => ({ ok: false, errors: [e.message] }));
      if (!r.ok || r.inserted || r.errors?.length) {
        console.log(`[IG][комментарии] обход: постов ${r.posts ?? 0}, комментариев ${r.comments ?? 0}, новых ${r.inserted ?? 0}`
          + (r.errors?.length ? `, ошибки: ${r.errors.slice(0, 2).join('; ')}` : ''));
      }
    };
    setTimeout(run, 60_000);
    setInterval(run, commentsEvery);
  }
  if (process.env.INSTAGRAM_MONITOR === 'true') monitor.start();
  else console.log('[IG] монитор выключен (INSTAGRAM_MONITOR != true)');
});
