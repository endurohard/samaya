// Транспорт и БД подменены: реальные части и guard, никаких запросов Meta.
import { test, mock, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
process.env.DEFAULT_COMPANY_ID = 'policy-fixture';
import { setTimeout as wait } from 'node:timers/promises';
process.env.INSTAGRAM_AUTOREPLY = 'true';
process.env.INSTAGRAM_REPLY_DELAY_MS = '1';
process.env.INSTAGRAM_REPLY_JITTER_MS = '0';
let notices = [], marks = [], cleared = 0;
let policy, username, calls, onText, onUpload, onMedia;
mock.module('../src/store.js', { namedExports: {
  pool: { query: async sql => {
    if (sql.includes('ai.reply_is_unsafe')) return { rows: [] };
    if (sql.includes('ai.channel_settings')) {
      if (policy instanceof Error) throw policy;
      return { rows: [{ test_mode: policy.testMode, test_users: policy.testUsers }] };
    }
    if (username instanceof Error) throw username;
    return { rows: [{ username }] };
  } },
  channelSettings: async () => { if (policy instanceof Error) throw policy; return policy; },
  threadUsername: async () => { if (username instanceof Error) throw username; return username; },
  saveOutgoingMedia: async () => ({ rel: 'test.jpg', mime: 'image/jpeg', size: 1 }),
  saveMessages: async (...args) => { calls.saved.push(args); return { saved: 1 }; },
  upsertThread: async () => null,
  saveDraft: async () => {}, clearDraft: async () => { cleared++; },
  findClientByPhone: async () => null, linkThreadToClient: async () => {},
  threadHasName: async () => true, markBot: async (id, body) => { marks.push(body); },
  cachedAttachment: async () => null, rememberAttachment: async () => {}, forgetAttachment: async () => {},
} });
mock.module('../src/graph.js', { namedExports: {
  sendMessage: async (id, text, opts) => { calls.opts.push(opts); calls.text.push(text); await onText(); return { ok: true }; },
  fetchProfile: async () => null,
  uploadAttachment: async () => { await onUpload(); return { ok: true, attachmentId: 'fixture' }; },
  sendMediaMessage: async (...args) => { calls.opts.push(args[3]); calls.media++; return onMedia(); },
} });
const { sendParts } = await import('../src/parts.js');
const { autoReplyAllowed, createManualContext } = await import('../src/auto-reply-policy.js');
const { handleMessages, replyQueueSize } = await import('../src/webhook.js');
const options = { beforeSend: () => autoReplyAllowed('fixture') };
beforeEach(() => {
  policy = { testMode: false, testUsers: [] }; username = 'client';
  calls = { text: [], media: 0, saved: [], opts: [] };
  onText = async () => {}; onUpload = async () => {}; onMedia = () => ({ ok: true });
  mock.method(globalThis, 'setTimeout', fn => { queueMicrotask(fn); return 0; });
});
afterEach(() => mock.restoreAll());

test('часть 2 остановлена при включении обкатки после текста', async () => {
  onText = async () => { policy = { testMode: true, testUsers: [] }; };
  const r = await sendParts('fixture', [{ type: 'text', text: '1' }, { type: 'text', text: '2' }], null, options);
  assert.deepEqual(calls.text, ['1']); assert.equal(r.blocked, true); assert.equal(r.sent, 1);
  assert.equal(calls.saved.length, 1); assert.equal(r.ok, false);
});
test('фото не уходит, если список изменился во время upload', async () => {
  onUpload = async () => { policy = { testMode: true, testUsers: ['other'] }; };
  const r = await sendParts('fixture', [{ type: 'image', asset: 'legs-zones-front' }], null, options);
  assert.equal(calls.media, 0); assert.equal(r.blocked, true); assert.equal(r.sent, 0);
  assert.equal(calls.saved.length, 0);
});
test('fallback фото повторно проверяет политику после отказа attachment_id', async () => {
  onMedia = () => { policy = { testMode: true, testUsers: [] }; return { ok: false, error: 'invalid attachment' }; };
  const r = await sendParts('fixture', [{ type: 'image', asset: 'legs-zones-front' }], null, options);
  assert.equal(calls.media, 1); assert.equal(r.blocked, true); assert.equal(r.sent, 0);
});
test('ручной sendParts с capability передаёт контекст тексту и фото', async () => {
  policy = { testMode: true, testUsers: [] };
  const context = createManualContext({ companyId: process.env.DEFAULT_COMPANY_ID, actorId: 'staff', target: { kind: 'dm', id: 'fixture' } });
  const r = await sendParts('fixture', [{ type: 'text', text: 'ручной' }, { type: 'image', asset: 'legs-zones-front' }], null, { context });
  assert.ok(calls.opts.every(opts => opts?.context === context));
  assert.equal(r.ok, true); assert.equal(r.sent, 2); assert.equal(calls.media, 1);
});
for (const [label, p, who, allowed] of [
  ['пустой список', { testMode: true, testUsers: [] }, 'client', false],
  ['чужой ник', { testMode: true, testUsers: ['client2'] }, 'client', false],
  ['неизвестный ник', { testMode: true, testUsers: ['client'] }, null, false],
  ['ошибка БД policy', new Error('fixture DB down'), 'client', false],
  ['ошибка БД username', { testMode: true, testUsers: ['client'] }, new Error('fixture username DB down'), false],
  ['нормализация', { testMode: true, testUsers: [' @ClIeNt '] }, ' @CLIENT ', true],
  ['OFF не требует ника', { testMode: false, testUsers: [] }, null, true],
]) test('guard: ' + label, async () => {
  policy = p; username = who;
  assert.equal(await autoReplyAllowed('fixture'), allowed);
});

test('реальный webhook + части: обкатка останавливает остаток без ложной доставки и уведомления', async () => {
  policy = { testMode: true, testUsers: ['client'] };
  notices = []; marks = []; cleared = 0;
  onText = async () => { policy = { testMode: true, testUsers: [] }; };
  mock.method(globalThis, 'fetch', async url => {
    if (!String(url).endsWith('/ai/reply')) { notices.push(String(url)); return { ok: true }; }
    return { ok: true, json: async () => ({ ok: true, action: 'sent', reply: 'Ответ',
      intro_key: 'fixture', reply_in_parts: true,
      reply_parts: [{ type: 'text', text: '1' }, { type: 'image', asset: 'legs-zones-front' }, { type: 'text', text: '2' }],
    }) };
  });
  await handleMessages([{ threadId: 'fixture', fromMe: false, text: 'цена', at: new Date() }]);
  for (let i = 0; replyQueueSize() && i < 50; i++) await wait(5);
  assert.equal(replyQueueSize(), 0);
  assert.deepEqual(calls.text, ['1']); assert.equal(calls.media, 0);
  assert.equal(cleared, 0); assert.deepEqual(notices, []); assert.deepEqual(marks, ['1']);
  assert.equal(calls.saved.filter(a => a[1][0].from_me).length, 1);
});
test('после фото удаление аккаунта из списка останавливает следующий текст', async () => {
  policy = { testMode: true, testUsers: ['client'] };
  onMedia = () => { policy = { testMode: true, testUsers: [] }; return { ok: true }; };
  const r = await sendParts('fixture', [{ type: 'image', asset: 'legs-zones-front' }, { type: 'text', text: '2' }], null, options);
  assert.equal(r.blocked, true); assert.equal(r.sent, 1);
  assert.equal(calls.media, 1); assert.deepEqual(calls.text, []);
});
test('ручное фото: capability сохраняется при invalid attachment → multipart fallback', async () => {
  policy = { testMode: true, testUsers: [] };
  const context = createManualContext({ companyId: process.env.DEFAULT_COMPANY_ID, actorId: 'staff', target: { kind: 'dm', id: 'fixture' } });
  onMedia = () => calls.media === 1 ? { ok: false, error: 'invalid attachment' } : { ok: true };
  const result = await sendParts('fixture', [{ type: 'image', asset: 'legs-zones-front' }], null, { context });
  assert.equal(result.ok, true); assert.equal(calls.media, 2);
  assert.ok(calls.opts.every(opts => opts.context === context));
});
test('части без hook тоже auto: никакого text/image/upstream upload вне whitelist', async () => {
  policy = { testMode: true, testUsers: [] };
  let uploads = 0; onUpload = async () => { uploads++; };
  const result = await sendParts('fixture', [{ type: 'text', text: 'denied' }, { type: 'image', asset: 'legs-zones-front' }]);
  assert.equal(result.blocked, true); assert.equal(result.sent, 0);
  assert.deepEqual(calls.text, []); assert.equal(calls.media, 0); assert.equal(uploads, 0);
});
