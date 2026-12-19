// Все сетевые sinks настоящие; БД и сеть изолированы от внешнего мира.
import { test, mock, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
process.env.DEFAULT_COMPANY_ID = 'company-a';
let policy, peers, comments, requests, credentialRead, networkFailure;
mock.module('../src/store.js', { namedExports: {
  pool: { query: async (sql, params) => {
    if (sql.includes('ai.reply_is_unsafe')) return { rows: [] };
    if (sql.includes('integration_credentials')) {
      await credentialRead(); return { rows: [{ token: 'fixture', meta: { host: 'graph.instagram.com' } }] };
    }
    if (sql.includes('ai.channel_settings')) {
      if (policy instanceof Error) throw policy;
      assert.deepEqual(params, ['company-a', 'instagram']);
      return { rows: policy ? [policy] : [] };
    }
    if (sql.includes('instagram.threads')) {
      assert.ok(sql.includes('company_id')); assert.ok(params.includes('company-a'));
      return { rows: peers[params.find(p => p !== 'company-a')] ? [peers[params.find(p => p !== 'company-a')]] : [] };
    }
    if (/^(INSERT|UPDATE)/.test(sql.trim())) return { rows: [], rowCount: 1 };
    if (sql.includes('instagram.comments')) {
      assert.ok(sql.includes('company_id')); assert.ok(params.includes('company-a'));
      return { rows: comments[params.find(p => p !== 'company-a')] ? [comments[params.find(p => p !== 'company-a')]] : [] };
    }
    throw new Error('unexpected fixture SQL: ' + sql);
  } },
  channelSettings: async () => ({ testMode: policy?.test_mode, testUsers: policy?.test_users }),
  threadUsername: async id => peers[id]?.username,
} });
mock.module('undici', { namedExports: { Agent: class {}, ProxyAgent: class {} } });
const G = await import('../src/graph.js');
const P = await import('../src/auto-reply-policy.js');
const C = await import('../src/comments.js');
beforeEach(() => {
  policy = { test_mode: true, test_users: ['allowed'] };
  peers = { denied: { username: 'outsider' }, allowed: { username: 'Allowed' } };
  comments = { c1: { comment_id: 'c1', parent_id: null, username: 'allowed' }, c2: { comment_id: 'c2', parent_id: 'c1', username: 'outsider' } };
  requests = []; credentialRead = async () => {}; networkFailure = false;
  mock.method(globalThis, 'setTimeout', fn => { queueMicrotask(fn); return 0; });
  mock.method(globalThis, 'fetch', async (url, opts) => {
    requests.push([url, opts]);
    if (networkFailure) { policy.test_users = []; throw new Error('fixture offline'); }
    return { ok: true, json: async () => ({ message_id: 'fixture' }) };
  });
});
afterEach(() => mock.restoreAll());
const sinks = [
  ['text', (id, opts) => G.sendMessage(id, 'text', opts)],
  ['attachment', (id, opts) => G.sendMediaMessage(id, { attachmentId: 'cached' }, 'image', opts)],
  ['multipart', (id, opts) => G.sendMediaMessage(id, { buf: Buffer.from('file') }, 'image', opts)],
  ['generic messages', (id, opts) => G.graphCall('POST', 'me/messages', { ...opts, body: { recipient: { id }, message: { text: 'text' } } })],
];
for (const [label, send] of sinks) {
  test(label + ': отсутствие hook или true не обходит обкатку', async () => {
    for (const opts of [{}, { beforeSend: async () => true }, { context: { manual: true, target: { kind: 'dm', id: 'denied' } }, username: 'allowed' }]) {
      assert.equal((await send('denied', opts)).blocked, true);
    }
    assert.equal(requests.length, 0);
  });
}
for (const [label, send] of sinks) {
  test(label + ': manual capability связан с точным tenant/target, копия не даёт прав', async () => {
    const context = P.createManualContext({ companyId: 'company-a', actorId: 'staff', target: { kind: 'dm', id: 'denied' } });
    assert.equal((await send('denied', { context })).ok, true);
    for (const bad of [JSON.parse(JSON.stringify(context)), P.createManualContext({ companyId: 'foreign', actorId: 'staff', target: { kind: 'dm', id: 'denied' } }), P.createManualContext({ companyId: 'company-a', actorId: 'staff', target: { kind: 'dm', id: 'other' } })]) {
      assert.equal((await send('denied', { context: bad })).blocked, true);
    }
    assert.equal(requests.length, 1);
  });
  test(label + ': режим/список перечитываются после credentials и сетевой паузы без hook', async () => {
    credentialRead = async () => { policy.test_users = []; };
    assert.equal((await send('allowed')).blocked, true); assert.equal(requests.length, 0);
    policy.test_users = ['allowed']; credentialRead = async () => {}; networkFailure = true;
    assert.equal((await send('allowed')).blocked, true); assert.equal(requests.length, 1);
  });
  test(label + ': неизвестный tenant/recipient и некорректная политика fail closed', async () => {
    for (const invalid of [null, {}, { test_mode: 'false', test_users: [] }, { test_mode: false, test_users: 'allowed' }, { test_mode: false, test_users: [123] }, new Error('fixture DB down')]) {
      policy = invalid;
      assert.equal((await send('allowed')).blocked, true);
    }
    policy = { test_mode: false, test_users: [] };
    assert.equal((await send('unknown')).blocked, true);
    peers.denied.company_id = 'foreign';
    assert.equal((await send('denied')).blocked, true);
    const old = process.env.DEFAULT_COMPANY_ID;
    try { process.env.DEFAULT_COMPANY_ID = ''; assert.equal((await send('allowed')).blocked, true); }
    finally { process.env.DEFAULT_COMPANY_ID = old; }
    assert.equal(requests.length, 0);
  });
  test(label + ': whitelist точный, wildcard/supplied username не работает; OFF работает', async () => {
    for (const users of [['*'], ['allow%'], ['allow_'], ['allowed.evil']]) {
      policy.test_users = users; assert.equal((await send('allowed', { username: 'allowed', beforeSend: async () => true })).blocked, true);
    }
    policy.test_users = [' @ALLOWED ']; assert.equal((await send('allowed')).ok, true);
    policy.test_mode = false; assert.equal((await send('denied')).ok, true);
    assert.equal(requests.length, 2);
  });
  test(label + ': дополнительный callback не может переключить policy после обязательной проверки', async () => {
    assert.equal((await send('allowed', { beforeSend: async () => { policy.test_users = []; return true; } })).blocked, true);
    assert.equal(requests.length, 0);
  });
}
for (const [label, send] of [
  ['public', (id, opts) => G.graphCall('POST', 'c1/replies', { ...opts, commentId: id, query: { message: 'reply' } })],
  ['private', (id, opts) => G.graphCall('POST', 'me/messages', { ...opts, body: { recipient: { comment_id: id }, message: { text: 'reply' } } })],
]) {
  test(label + ': comment author whitelist, subject capability, tenant и retry', async () => {
    assert.equal((await send('c2')).blocked, true);
    const context = P.createManualContext({ companyId: 'company-a', actorId: 'staff', target: { kind: 'comment', id: 'c2' } });
    assert.equal((await send('c2', { context })).ok, true);
    assert.equal((await send('c2', { context: {} })).blocked, true);
    comments.c2.company_id = 'foreign'; assert.equal((await send('c2', { context })).blocked, true);
    comments.c2.company_id = 'company-a'; comments.c2.username = 'allowed';
    networkFailure = true;
    assert.equal((await send('c2')).blocked, true);
    assert.equal(requests.length, 2);
  });
}
test('public: subject не даёт разрешения произвольному parent, даже manual', async () => {
  const context = P.createManualContext({ companyId: 'company-a', actorId: 'staff', target: { kind: 'comment', id: 'c1' } });
  assert.equal((await G.graphCall('POST', 'foreign/replies', { context, commentId: 'c1', query: { message: 'reply' } })).blocked, true);
  assert.equal(requests.length, 0);
});
test('public: parent должен существовать именно в текущей компании', async () => {
  comments.c2.username = 'allowed'; delete comments.c1;
  assert.equal((await G.graphCall('POST', 'c1/replies', { commentId: 'c2', query: { message: 'reply' } })).blocked, true);
  assert.equal(requests.length, 0);
});
test('generic Graph: query-подмена recipient и HTTP method не дают обход', async () => {
  for (const [method, path, opts] of [
    ['POST', 'me/messages', { body: { recipient: { id: 'allowed' }, message: { text: 'x' } }, query: { recipient: JSON.stringify({ id: 'denied' }) } }],
    ['GET', 'me/messages', { query: { method: 'POST', recipient: JSON.stringify({ id: 'denied' }), message: 'x' } }],
    ['POST', 'me/messages?recipient=denied', {}], ['POST', 'me/batch', { body: { message: 'x' } }],
    ['PATCH', 'me/messages', { body: { recipient: { id: 'allowed' } } }],
  ]) assert.equal((await G.graphCall(method, path, opts)).blocked, true);
  assert.equal(requests.length, 0);
});

test('capability: неполный или неверно типизированный human intent нельзя mint', () => {
  for (const bad of [undefined, {}, { companyId: 'company-a', actorId: {}, target: { kind: 'dm', id: 'denied' } }, { companyId: 'company-a', actorId: 'staff', target: { kind: 'dm', id: 123 } }]) {
    assert.throws(() => P.createManualContext(bad), TypeError);
  }
});
test('generic GET: raw query в relPath не обходит классификацию method override', async () => {
  assert.equal((await G.graphCall('GET', 'me/messages?method=POST&recipient=denied')).blocked, true);
  assert.equal(requests.length, 0);
});

for (const [label, helper] of [['public helper', C.replyPublic], ['private helper', C.replyPrivate]]) {
  test(label + ': реальный caller передаёт manual capability и subject родителя', async () => {
    comments.c2.media_id = 'media1'; comments.c2.commented_at = new Date();
    assert.equal((await helper('c2', 'reply', 'staff')).blocked, true);
    const context = P.createManualContext({ companyId: 'company-a', actorId: 'staff', target: { kind: 'comment', id: 'c2' } });
    assert.equal((await helper('c2', 'reply', 'staff', { context })).ok, true);
    assert.equal(requests.length, 1);
  });
}
for (const kind of ['video', 'audio']) test(kind + ': raw и cached media не обходят обязательную политику', async () => {
  for (const file of [{ attachmentId: 'fixture' }, { buf: Buffer.from('file') }]) {
    assert.equal((await G.sendMediaMessage('denied', file, kind)).blocked, true);
  }
  assert.equal(requests.length, 0);
});
