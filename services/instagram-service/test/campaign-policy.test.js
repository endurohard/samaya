import { test, mock, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
process.env.DEFAULT_COMPANY_ID = 'campaign-fixture';
process.env.INSTAGRAM_CAMPAIGN_HOUR_FROM = '0';
process.env.INSTAGRAM_CAMPAIGN_HOUR_TO = '24';
let allowed, apiResult, browserResult, apiCalls, browserCalls, onApi;
mock.module('../src/store.js', { namedExports: {
  pool: { query: async sql => ({ rows: sql.includes('channel_settings') ? [{ test_mode: true, test_users: allowed ? ['client'] : [] }] : [{ username: 'client' }] }) },
  upsertThread: async () => null, saveMessages: async () => {}, alreadySent: async () => false,
  sentSince: async () => false, markAuthor: async () => {}, authorName: async () => 'staff',
} });
const { Campaign } = await import('../src/campaign.js');
let campaign;
beforeEach(() => {
  allowed = false; apiCalls = 0; browserCalls = 0; apiResult = { ok: true }; browserResult = { ok: true }; onApi = () => {};
  campaign = new Campaign({ sendToThread: async () => { browserCalls++; return browserResult; } }, async () => { apiCalls++; onApi(); return apiResult; });
  campaign._waitAbortable = async () => {};
});
async function run() {
  await campaign._run([{ thread_id: '123', username: 'client' }], 'campaign', { dailyLimit: 30, batchSize: 10, minDelayMs: 0, maxDelayMs: 0 }, { id: 'human-initiator' });
  return campaign.status();
}
test('кампания: JWT инициатора не освобождает auto, supplied username не допускает', async () => {
  const result = await run();
  assert.equal(apiCalls, 0); assert.equal(browserCalls, 0);
  assert.equal(result.blocked_total, 1); assert.equal(result.failed_total, 0); assert.equal(result.sent, 0);
});
test('кампания: blocked Graph не считается сбоем и не запускает browser fallback', async () => {
  allowed = true; apiResult = { ok: false, blocked: true, reason: 'обкатка' };
  const result = await run();
  assert.equal(browserCalls, 0); assert.equal(result.blocked_total, 1); assert.equal(result.failed_total, 0);
});
test('кампания: policy меняется перед browser fallback, отказ не становится false failure', async () => {
  allowed = true; apiResult = { ok: false, error: 'токен Instagram не сохранён' }; onApi = () => { allowed = false; };
  const result = await run();
  assert.equal(browserCalls, 0); assert.equal(result.blocked_total, 1); assert.equal(result.failed_total, 0);
});
test('кампания: browser blocked — отдельный запрет, не серия ошибок', async () => {
  allowed = true; apiResult = { ok: false, error: 'токен Instagram не сохранён' }; browserResult = { ok: false, blocked: true };
  const result = await run();
  assert.equal(browserCalls, 1); assert.equal(result.blocked_total, 1); assert.equal(result.failed_total, 0);
});
test('кампания: после длинного перерыва whitelist перечитывается для следующего получателя', async () => {
  allowed = true;
  campaign._waitAbortable = async () => { allowed = false; };
  await campaign._run([{ thread_id: '123' }, { thread_id: '456' }], 'campaign', {
    dailyLimit: 30, batchSize: 1, minDelayMs: 0, maxDelayMs: 0, batchPauseMinMs: 1, batchPauseMaxMs: 1,
  });
  const result = campaign.status();
  assert.equal(apiCalls, 1); assert.equal(browserCalls, 0);
  assert.equal(result.sent, 1); assert.equal(result.blocked_total, 1); assert.equal(result.failed_total, 0);
});
