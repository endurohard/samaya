// Браузер и LLM — фикстуры, монитор не запускает свои фоновые циклы.
import { test, mock, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
process.env.DEFAULT_COMPANY_ID = 'policy-fixture';
let policy, username, afterPrepare, afterWait, sent, cleared;
mock.module('../src/store.js', { namedExports: {
  upsertThread: async () => null, saveMessages: async () => ({ saved: 1 }),
  findClientByPhone: async () => null, linkThreadToClient: async () => {},
  listThreadMessages: async () => [], saveDraft: async () => {},
  clearDraft: async () => { cleared++; },
  pool: { query: async sql => {
    if (sql.includes('ai.channel_settings')) {
      if (policy instanceof Error) throw policy;
      return { rows: [{ test_mode: policy.testMode, test_users: policy.testUsers }] };
    }
    if (username instanceof Error) throw username;
    return { rows: [{ username }] };
  } },
  channelSettings: async () => { if (policy instanceof Error) throw policy; return policy; },
  threadUsername: async () => username,
} });
mock.module('../src/assistant.js', { namedExports: {
  prepareReply: async () => { await afterPrepare(); return { ok: true, autosend: true, draft: 'fixture' }; },
} });
const { Monitor } = await import('../src/monitor.js');
let monitor;
beforeEach(() => {
  policy = { testMode: false, testUsers: [] }; username = 'client'; sent = 0; cleared = 0;
  afterPrepare = async () => {}; afterWait = () => {};
  mock.method(globalThis, 'setTimeout', fn => { afterWait(); queueMicrotask(fn); return 0; });
  monitor = new Monitor({ sendToThread: async () => { sent++; return { ok: true }; }, readThread: async () => ({ items: [] }) });
});
afterEach(() => mock.restoreAll());
test('browser AI: включение обкатки во время паузы блокирует egress', async () => {
  afterWait = () => { policy = { testMode: true, testUsers: [] }; };
  await monitor._maybeReply('fixture');
  assert.equal(sent, 0); assert.equal(cleared, 0); assert.equal(monitor.stats.autosent, 0);
});
test('browser AI: ошибка БД после LLM не разрешает отправку', async () => {
  afterPrepare = async () => { policy = new Error('fixture DB down'); };
  await monitor._maybeReply('fixture');
  assert.equal(sent, 0); assert.equal(monitor.stats.autosent, 0);
});
test('browser AI: OFF сохраняет обычную отправку', async () => {
  await monitor._maybeReply('fixture');
  assert.equal(sent, 1); assert.equal(cleared, 1); assert.equal(monitor.stats.autosent, 1);
});
test('browser AI: нормализованный разрешённый аккаунт проходит', async () => {
  policy = { testMode: true, testUsers: [' @CLIENT '] }; username = 'Client';
  await monitor._maybeReply('fixture');
  assert.equal(sent, 1);
});
