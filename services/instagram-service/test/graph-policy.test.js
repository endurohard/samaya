// Проверяем реальный Graph wrapper, fetch — только локальная фикстура.
import { test, mock, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
process.env.DEFAULT_COMPANY_ID = 'graph-fixture';
let allowed, requests, credentialRead, networkFailure;
mock.module('../src/store.js', { namedExports: {
  pool: { query: async sql => {
    if (sql.includes('ai.reply_is_unsafe')) return { rows: [] };
    if (sql.includes('integration_credentials')) { await credentialRead(); return { rows: [{ token: 'fixture', meta: { host: 'graph.instagram.com' } }] }; }
    if (sql.includes('channel_settings')) return { rows: [{ test_mode: !allowed, test_users: [] }] };
    return { rows: [{ username: 'client' }] };
  } },
  channelSettings: async () => ({ testMode: !allowed, testUsers: [] }),
  threadUsername: async () => 'client',
} });
mock.module('undici', { namedExports: { Agent: class {}, ProxyAgent: class {} } });
const { sendMessage, sendMediaMessage } = await import('../src/graph.js');
const { autoReplyAllowed, createManualContext } = await import('../src/auto-reply-policy.js');
const options = { beforeSend: () => autoReplyAllowed('fixture') };
beforeEach(() => {
  allowed = true; requests = 0; credentialRead = async () => {}; networkFailure = false;
  mock.method(globalThis, 'setTimeout', fn => { queueMicrotask(fn); return 0; });
  mock.method(globalThis, 'fetch', async () => {
    requests++;
    if (networkFailure) { allowed = false; throw new Error('fixture network down'); }
    return { ok: true, json: async () => ({ message_id: 'fixture' }) };
  });
});
afterEach(() => mock.restoreAll());
for (const [label, send] of [
  ['text', opts => sendMessage('fixture', 'text', opts)],
  ['attachment_id', opts => sendMediaMessage('fixture', { attachmentId: 'fixture' }, 'image', opts)],
  ['multipart', opts => sendMediaMessage('fixture', { buf: Buffer.from('fixture') }, 'image', opts)],
]) {
  test(label + ': policy меняется во время чтения credentials — fetch не вызван', async () => {
    credentialRead = async () => { allowed = false; };
    const r = await send(options);
    assert.equal(requests, 0); assert.equal(r.blocked, true);
  });
  test(label + ': сетевой retry заново проверяет policy', async () => {
    networkFailure = true;
    const r = await send(options);
    assert.equal(requests, 1); assert.equal(r.blocked, true);
  });
  test(label + ': ручной транспорт с capability остаётся доступен', async () => {
    allowed = false;
    const context = createManualContext({ companyId: process.env.DEFAULT_COMPANY_ID, actorId: 'staff', target: { kind: 'dm', id: 'fixture' } });
    const r = await send({ context });
    assert.equal(requests, 1); assert.equal(r.ok, true);
  });
}
