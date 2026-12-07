import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { createHash, randomUUID } from 'node:crypto';
import { SignJWT } from 'jose';

process.env.JWT_SECRET = 'fixture-only-jwt-secret-not-a-real-credential';
process.env.INTERNAL_TOKEN = 'fixture-internal';
process.env.DEFAULT_COMPANY_ID = 'company-one';
process.env.INSTAGRAM_COMMENTS_SYNC_MS = '0';
const secret = new TextEncoder().encode(process.env.JWT_SECRET);
const contexts = new WeakSet();
const calls = [];
let fallback = false;
let transportDenied = false;
const cleared = [];
const capture = async (...args) => { calls.push(args); return { ok: true, sent: 1 }; };
const ig = { screenshot: async () => Buffer.from('png').toString('base64'), clickAt: capture,
  typeText: async (...args) => { await capture(...args); return transportDenied ? {ok:false,blocked:true} : {ok:true}; }, gotoUrl: capture, sendToThread: async (...args) => { await capture(...args); return transportDenied ? {ok:false,blocked:true} : {ok:true}; }, readThread: async () => ({}),
  getStatus: () => ({ ready: true }), initialize: async () => {} };
mock.module('../src/instagram.js', { defaultExport: ig });
mock.module('../src/monitor.js', { namedExports: { Monitor: class { status() { return {}; } } } });
mock.module('../src/assistant.js', { namedExports: { aiStatus: () => ({}), prepareReply: async () => ({}) } });
mock.module('../src/graph.js', { namedExports: {
  verifySignature: () => ({ ok: false }), verifyChallenge: () => ({ ok: false }), parseWebhook: () => [],
  webhookStatus: () => ({}), fetchProfile: async () => ({}),
  sendMessage: async (...args) => { await capture(...args); return fallback ? { ok: false, error: 'токен Instagram не сохранён' } : { ok: true }; },
  sendMediaMessage: capture,
} });
mock.module('../src/webhook.js', { namedExports: { handleMessages: async () => ({}), autoreplyEnabled: () => false } });
const store = Object.fromEntries(['listThreads','listThreadMessages','listByClient','linkThreadToClient','newIncoming','unreadCount','markAuthor','authorName','saveMessages','upsertThread','saveDraft','clearDraft','pendingDrafts','searchThreads','mediaOf','signMediaPath','signedMediaPath'].map(n => [n, async () => null]));
Object.assign(store, { clearDraft: async id => cleared.push(id), pool: { query: async () => ({ rows: [] }) }, getDraft: async () => ({ ai_draft: 'draft' }), saveOutgoingMedia: async b => ({ rel: 'file.jpg', mime: 'image/jpeg', size: b.length }) });
mock.module('../src/store.js', { namedExports: store });
mock.module('../src/campaign.js', { namedExports: { Campaign: class { start() { return { ok: true }; } }, PACES: {}, spin: s => s, spinVariants: () => 1, humanize: s => s } });
mock.module('../src/comments.js', { namedExports: Object.fromEntries(['parseCommentChanges','upsertComment','syncRecentComments','listComments','replyPublic','replyPrivate','setHidden','setStatus'].map(n => [n, capture])) });
mock.module('../src/parts.js', { namedExports: { sendParts: capture, threadClientId: async () => null } });
mock.module('../src/auto-reply-policy.js', { namedExports: { createManualContext: data => { const c = Object.freeze({ ...data }); contexts.add(c); return c; } } });
const nativeFetch = globalThis.fetch;
globalThis.fetch = (url, opts) => String(url).includes('/api/salons/ai/shortcut/')
  ? Promise.resolve({ ok: true, json: async () => ({ parts: [{ type: 'text', text: 'shortcut' }] }) })
  : nativeFetch(url, opts);

const token = (company = 'company-one', send = true) => new SignJWT({ type: 'access', role: 'master', company_id: company, permissions: { 'messages.view': true, 'messages.send': send } }).setProtectedHeader({ alg: 'HS256' }).setSubject('staff-1').setIssuedAt().setExpirationTime('5m').sign(secret);
const digest = body => createHash('sha256').update(Buffer.isBuffer(body) ? body : JSON.stringify(body)).digest('hex');
async function proof(path, target, body, extra = {}) {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({ company_id: 'company-one', operation: path, target_id: target, content_sha256: digest(body), tg_chat_id: '-100123', tg_message_id: '4', iat: now, exp: now + 60, ...extra })
    .setProtectedHeader({ alg: 'HS256' }).setSubject('telegram:123').setIssuer('samaya-salon-telegram').setAudience('samaya-instagram-manual').setJti(randomUUID()).sign(secret);
}

test('реальные HTTP routes: staff capability, tenant, service proof и live JWT', async t => {
  // До изменения boundary экспорт отсутствует: изолируем listen, не запускаем Chrome/таймеры.
  const express = (await import('express')).default;
  const originalListen = express.application.listen;
  express.application.listen = function () { return {}; };
  const { app } = await import('../src/index.js');
  express.application.listen = originalListen;
  assert.ok(app, 'index должен экспортировать реальное Express app без запуска prod');
  app.listen = originalListen;
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  async function request(path, body, headers = {}, method = 'POST') {
    calls.length = 0;
    cleared.length = 0;
    return nativeFetch(base + path, { method, headers: { ...(body && !Buffer.isBuffer(body) ? { 'Content-Type': 'application/json' } : {}), ...headers }, ...(body ? { body: Buffer.isBuffer(body) ? body : JSON.stringify(body) } : {}) });
  }
  const staff = { Authorization: `Bearer ${await token()}` };
  const read = { Authorization: `Bearer ${await token('company-one', false)}` };
  const foreign = { Authorization: `Bearer ${await token('foreign')}` };
  const internal = { 'X-Internal-Token': 'fixture-internal' };
  const routes = [
    ['/api/instagram/send', { thread_id: 'outside', message: 'hi' }],
    ['/api/instagram/send-shortcut', { thread_id: 'outside', code: '000' }],
    ['/api/instagram/send-media?thread_id=outside', Buffer.from('photo'), { 'Content-Type': 'image/jpeg' }],
    ['/api/instagram/threads/outside/draft/send', {}],
    ['/api/instagram/comments/comment-1/reply', { text: 'hi' }],
    ['/api/instagram/comments/comment-1/private', { text: 'hi' }],
  ];
  for (const [path, body, extra = {}] of routes) {
    await t.test(path, async () => {
      for (const [headers, expected] of [[{},401],[read,403],[foreign,403]]) {
        assert.equal((await request(path,body,{ ...extra,...headers })).status, expected);
        assert.equal(calls.length, 0);
      }
      assert.equal((await request(path,body,{ ...extra,...staff })).status, 200);
      assert.ok(calls.length);
      assert.ok(calls.every(args => contexts.has(args.at(-1)?.context)), 'каждый sink получает capability');
      assert.equal((await request(path,body,{ ...extra,...internal })).status, 200);
      assert.ok(calls.every(args => args.at(-1)?.context === undefined), 'internal не становится manual');
    });
  }
  await t.test('поддельные body flags не mint manual; fallback сохраняет context', async () => {
    const body = { thread_id: 'outside', message: 'hi', manual: true, source: 'manual', author_id: 'staff-1', username: 'allowed' };
    await request('/api/instagram/send',body,internal);
    assert.equal(calls[0].at(-1)?.context, undefined);
    fallback = true;
    for (const [path, payload] of [['/api/instagram/send', body], ['/api/instagram/threads/outside/draft/send', {}]]) {
      await request(path,payload,staff);
      assert.equal(calls.length, 2);
      assert.ok(contexts.has(calls[0].at(-1).context));
      assert.equal(calls[0].at(-1).context, calls[1].at(-1).context);
    }
    fallback = false;
  });
  await t.test('отказ browser fallback/live не считается успешной доставкой', async () => {
    fallback = true;
    transportDenied = true;
    for (const [path, body] of [['/api/instagram/send',{thread_id:'outside',message:'hi'}],['/api/instagram/threads/outside/draft/send',{}]]) {
      assert.equal((await request(path,body,staff)).status,502);
      assert.equal(cleared.length,0);
    }
    assert.equal((await request('/api/instagram/live/type',{text:'hi'},staff)).status,409);
    fallback = false;
    transportDenied = false;
  });
  await t.test('TG proof привязан к bytes, target, path, tenant и сроку', async () => {
    for (const [path, body, extra = {}] of routes.slice(0,3)) {
      const op = path.split('?')[0];
      const valid = await proof(op,'outside',body);
      const headers = { ...extra,...internal,'X-Instagram-Manual-Proof': valid };
      assert.equal((await request(path,body,headers)).status,200);
      assert.ok(contexts.has(calls[0].at(-1)?.context));
      for (const bad of ['fake',await token(),await proof(op,'other',body),await proof(op,'outside',body,{ company_id:'foreign' }),await proof('/other','outside',body),await proof(op,'outside',body,{ iat: 1, exp: 2 }),await proof(op,'outside',body,{ exp: Math.floor(Date.now()/1000)+600 }),await proof(op,'outside',body,{ tg_chat_id: null })]) {
        assert.equal((await request(path,body,{...headers,'X-Instagram-Manual-Proof':bad})).status,403);
        assert.equal(calls.length,0);
      }
      const changed = Buffer.isBuffer(body) ? Buffer.from('changed') : {...body, changed:true};
      assert.equal((await request(path,changed,headers)).status,403);
      assert.equal((await request(path,body,{...extra,...staff,'X-Instagram-Manual-Proof':valid})).status,403);
      if (Buffer.isBuffer(body)) assert.equal((await request(path.replace('outside','other'),body,headers)).status,403);
    }
  });
  await t.test('campaign не получает manual; плохой proof не маскируется service auth', async () => {
    await request('/api/instagram/send',{thread_id:'outside',message:'campaign',source:'campaign'},staff);
    assert.equal(calls[0].at(-1)?.context,undefined);
    assert.equal((await request('/api/instagram/campaign/start',{ recipients:[],message:'hi' },{...internal,'X-Instagram-Manual-Proof':'fake'})).status,403);
    assert.equal((await request('/api/instagram/send',{thread_id:'outside',message:'hi'},{ Authorization: `Bearer ${await new SignJWT({ type:'access',role:'owner',company_id:'company-one' }).setProtectedHeader({alg:'HS256'}).setSubject('owner').setIssuedAt(1).setExpirationTime(2).sign(secret)}` })).status,401);
  });
  await t.test('live read защищён, mutations требуют JWT send', async () => {
    assert.equal((await request('/api/instagram/live/frame',null,{},'GET')).status,401);
    assert.equal((await request('/api/instagram/live/frame',null,read,'GET')).status,200);
    for (const action of ['click','type','goto']) {
      for (const [headers,expected] of [[{},401],[internal,403],[read,403],[foreign,403],[staff,200]]) {
        assert.equal((await request(`/api/instagram/live/${action}`,{text:'hi',x:1,y:2,url:'https://instagram.com'},headers)).status,expected);
        if (expected === 200) {
          const context = calls[0].at(-1).context;
          assert.ok(contexts.has(context));
          assert.deepEqual(context.target,{kind:'live',id:'page'});
        } else assert.equal(calls.length,0);
      }
    }
    const html = await (await request('/api/instagram/live',null,{},'GET')).text();
    assert.match(html,/localStorage.getItem\('access_token'\)/);
    assert.match(html,/Authorization/);
    assert.match(html,/if \(!r.ok\)/);
    // Исполняем настоящий inline JS без Chrome и сборки frontend.
    const elements = { screen: { addEventListener() {} }, st: { textContent:'' }, msg: { value:'не терять' } };
    const uiCalls = [];
    let uiToken = null;
    const sandbox = { document: { getElementById: id => elements[id] },
      localStorage: { getItem: key => { assert.equal(key,'access_token'); return uiToken; } },
      setTimeout() {}, URL,
      fetch: async (url, opts) => { uiCalls.push([url,opts]); return { ok:false,status:403 }; },
    };
    runInNewContext(html.match(/<script>([\s\S]*?)<\/script>/)[1],sandbox);
    await sandbox.send(true);
    assert.equal(uiCalls.length,0);
    assert.match(elements.st.textContent,/Войдите/);
    assert.equal(elements.msg.value,'не терять');
    uiToken = 'fixture-browser-jwt';
    await sandbox.send(true);
    assert.equal(elements.msg.value,'не терять');
    assert.equal(uiCalls[0][1].headers.Authorization,'Bearer fixture-browser-jwt');
    assert.equal(uiCalls[0][0],'/api/instagram/live/type');
  });
});
