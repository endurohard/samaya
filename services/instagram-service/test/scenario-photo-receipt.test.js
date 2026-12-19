// Реальные sendParts, Graph и saveOutgoingMedia; подменены только SQL и сеть.
import { test, mock, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';

process.env.DEFAULT_COMPANY_ID = 'company-a';
process.env.INTERNAL_TOKEN = 'fixture-service';
process.env.SALON_SERVICE_URL = 'http://salon.fixture';
process.env.INSTAGRAM_AUTOREPLY = 'true';
const mediaDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'ig-receipt-'));
process.env.INSTAGRAM_MEDIA_DIR = mediaDir;
const { pool } = await import('../src/store.js');
const { sendParts } = await import('../src/parts.js');
const options = { scenario: { permit: 'a'.repeat(64) } };
const photo = { type: 'image', asset: 'legs-zones-front' };
let posts, checks, persisted, persistFails;

beforeEach(() => {
  posts = []; checks = []; persisted = []; persistFails = false;
  mock.method(pool, 'query', async (sql, params) => {
    if (sql.includes('ai.reply_is_unsafe')) return { rows: [] };
    if (sql.includes('integration_credentials')) return { rows: [{ token: 'fixture', meta: { host: 'graph.instagram.com' } }] };
    if (sql.includes('INSERT INTO instagram.messages')) {
      if (persistFails) throw new Error('fixture DB persist unavailable');
      persisted.push(params); return { rowCount: 1, rows: [{ ig_id: params[0] }] };
    }
    if (sql.includes('instagram.threads')) return { rows: [{ company_id: 'company-a', thread_id: '123', username: 'outside' }] };
    if (sql.includes('ai.channel_settings')) return { rows: [{ test_mode: true, test_users: [] }] };
    throw new Error('unexpected SQL ' + sql);
  });
  mock.method(globalThis, 'setTimeout', fn => { queueMicrotask(fn); return 0; });
  mock.method(globalThis, 'fetch', async (url, opts) => {
    if (String(url).startsWith('http://salon.fixture/')) {
      checks.push(JSON.parse(opts.body)); return { ok: true, json: async () => ({ ok: true }) };
    }
    posts.push(opts.body); return { ok: true, json: async () => ({ message_id: `provider-${posts.length}` }) };
  });
});
afterEach(async () => {
  mock.restoreAll();
  await fsp.rm(path.join(mediaDir, 'outbox'), { recursive: true, force: true });
});

for (const code of ['ENOSPC', 'EACCES']) {
  for (const operation of ['mkdir', 'writeFile', 'rename']) {
    test(`${operation} ${code}: local photo failure stops before consume/provider, without losing an accepted receipt`, async t => {
      const original = fsp[operation];
      mock.method(fsp, operation, async (...args) => {
        if (String(args[0]).startsWith(mediaDir)) throw Object.assign(new Error(`fixture ${code}`), { code });
        return original(...args);
      });
      let result, thrown;
      try { result = await sendParts('123', [photo], null, options); } catch (e) { thrown = e; }
      t.diagnostic(JSON.stringify({ operation, code, accepted: posts.length, returned: result, thrown: thrown?.message }));
      assert.equal(thrown, undefined, 'real sendParts must return diagnostic, not throw away provider acceptance');
      assert.equal(result.ok, false);
      assert.match(result.error, new RegExp(code));
      assert.equal(result.sent, 0);
      assert.deepEqual(result.provider_ids, []);
      assert.deepEqual(result.receipts, []);
      assert.equal(posts.length, 0, 'local backup must precede provider acceptance');
      assert.equal(checks.filter(c => c.consume).length, 0, 'local failure must not consume the one-shot permit');
      assert.equal(persisted.length, 0);
    });
  }
}

for (const part of [photo, { type: 'text', text: 'approved' }]) {
  test(`${part.type}: DB failure after real provider acceptance returns receipt, not delivery success`, async () => {
    persistFails = true;
    const result = await sendParts('123', [part, { type: 'text', text: 'must not send' }], null, options);
    assert.equal(result.ok, false);
    assert.equal(result.sent, 1);
    assert.match(result.error, /DB persist unavailable/);
    assert.equal(posts.length, 1, 'accepted part is never automatically retried');
    assert.equal(checks.filter(c => c.consume).length, 1);
    assert.equal(persisted.length, 0);
    assert.deepEqual(result.provider_ids, ['provider-1'], 'provider id survives required DB persistence failure');
    assert.equal(result.receipts.length, 1);
    assert.equal(result.receipts[0].messageId, 'provider-1');
    assert.equal(result.receipts[0].part_index, 0);
    assert.deepEqual(result.receipts[0].part, part);
    assert.equal(result.receipts[0].persisted, false);
    if (part.type === 'image') {
      const saved = result.receipts[0].saved;
      assert.equal(saved.mime, 'image/jpeg');
      assert.ok(saved.size > 0);
      assert.deepEqual(await fsp.readFile(path.join(mediaDir, saved.rel)), await fsp.readFile(new URL('../assets/legs-zones-front.jpg', import.meta.url)));
    }
  });
}

test('partial acceptance keeps earlier photo receipt when the next local backup fails', async () => {
  const original = fsp.writeFile;
  let backups = 0;
  mock.method(fsp, 'writeFile', async (...args) => {
    if (String(args[0]).startsWith(mediaDir) && ++backups === 2) throw new Error('fixture ENOSPC next photo');
    return original(...args);
  });
  const result = await sendParts('123', [photo, { type: 'image', asset: 'legs-zones-back' }], null, options);
  assert.equal(result.ok, false);
  assert.match(result.error, /ENOSPC next photo/);
  assert.equal(result.sent, 1);
  assert.deepEqual(result.provider_ids, ['provider-1']);
  assert.equal(result.receipts.length, 1);
  assert.equal(result.receipts[0].persisted, true);
  assert.deepEqual(result.receipts[0].part, photo);
  assert.equal(posts.length, 1);
  assert.equal(checks.filter(c => c.consume).length, 1);
  assert.equal(persisted.length, 1);
});

test('partial acceptance keeps receipt when provider rejects the next part, without retry', async () => {
  const original = globalThis.fetch;
  mock.method(globalThis, 'fetch', async (url, opts) => {
    if (String(url).includes('graph.instagram.com') && posts.length === 1) {
      posts.push(opts.body); return { ok: false, status: 400, json: async () => ({ error: { message: 'fixture provider rejection' } }) };
    }
    return original(url, opts);
  });
  const result = await sendParts('123', [photo, { type: 'text', text: 'rejected' }, { type: 'text', text: 'must not send' }], null, options);
  assert.equal(result.ok, false);
  assert.equal(result.sent, 1);
  assert.match(result.error, /provider rejection/);
  assert.deepEqual(result.provider_ids, ['provider-1']);
  assert.equal(result.receipts.length, 1);
  assert.equal(result.receipts[0].persisted, true);
  assert.deepEqual(result.receipts[0].part, photo);
  assert.equal(posts.length, 2);
  assert.equal(persisted.length, 1);
  assert.equal(checks.filter(c => c.consume).length, 2);
});

test.after(async () => { await fsp.rm(mediaDir, { recursive: true, force: true }); await pool.end(); });
