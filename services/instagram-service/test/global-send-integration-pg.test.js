import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Module, { createRequire } from 'node:module';
import { SignJWT } from 'jose';

// Explicit opt-in; NEVER reuse the outbox/A/B databases or DATABASE_URL.
const rawURL = process.env.INSTAGRAM_GLOBAL_POLICY_TEST_URL;
function guardedURL(raw) {
  const u = new URL(raw);
  assert.equal(u.protocol, 'postgresql:');
  assert.ok(['127.0.0.1', 'localhost'].includes(u.hostname), 'only loopback PG');
  assert.equal(u.port, '55487', 'only isolated scratch cluster');
  assert.equal(u.pathname, '/samaya_global_policy_test', 'only D-owned database');
  assert.equal(u.search, '', 'no connection-option/host overrides');
  assert.equal(u.hash, '');
  assert.equal(u.password, '', 'trust-only scratch credentials');
  return u;
}
const root = fileURLToPath(new URL('../../../', import.meta.url));
const company = '00000000-0000-0000-0000-000000000001';
const foreign = '00000000-0000-0000-0000-000000000002';
const actor = '00000000-0000-0000-0000-000000000003';
const nativeFetch = globalThis.fetch;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// Compile C's actual source with its own installed dependencies, without edits
// to salon sources/dist or replacing signer/crypto/factory/SQL/credentials.
async function compileCommonJSImportNode(filename) {
  const req = createRequire(filename);
  const ts = req('typescript');
  const source = await fs.readFile(filename, 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  }}).outputText;
  const mod = new Module(filename);
  mod.filename = filename;
  mod.paths = Module._nodeModulePaths(path.dirname(filename));
  mod._compile(code, filename);
  return mod.exports;
}

test('database URL guard rejects other ports, databases and host overrides', () => {
  const valid = 'postgresql://fixture@127.0.0.1:55487/samaya_global_policy_test';
  assert.equal(guardedURL(valid).pathname, '/samaya_global_policy_test');
  for (const bad of [valid.replace('55487','5432'),valid.replace('127.0.0.1','production'),
    valid.replace('samaya_global_policy_test','samaya_outbox_test'),valid+'?host=remote',
    valid.replace('fixture@','fixture:secret@')]) assert.throws(() => guardedURL(bad));
});

test('real PostgreSQL + C signer → B HTTP → A mandatory Graph policy', {
  skip: !rawURL && 'set INSTAGRAM_GLOBAL_POLICY_TEST_URL to the dedicated loopback database',
  timeout: 180_000,
}, async t => {
  // Guard BEFORE opening an admin connection, CREATE, DROP, or schema DDL.
  const url = guardedURL(rawURL);
  const adminURL = new URL(url); adminURL.pathname = '/postgres';
  const admin = new pg.Client({ connectionString: adminURL.href });
  await admin.connect();
  try {
    const exists = await admin.query('SELECT 1 FROM pg_database WHERE datname=$1', ['samaya_global_policy_test']);
    if (!exists.rowCount) await admin.query('CREATE DATABASE samaya_global_policy_test');
  } finally { await admin.end(); }
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  t.after(() => db.end());
  const identity = (await db.query('SELECT current_database() db, inet_server_port() port, host(inet_server_addr()) host')).rows[0];
  assert.deepEqual(identity, { db:'samaya_global_policy_test', port:55487, host:'127.0.0.1' });
  assert.equal((await db.query('SELECT pg_try_advisory_lock(71420987) locked')).rows[0].locked, true, 'no parallel D fixture');
  const schemas = (await db.query("SELECT nspname FROM pg_namespace WHERE nspname NOT LIKE 'pg_%' AND nspname <> 'information_schema'")).rows;
  for (const {nspname} of schemas) {
    guardedURL(rawURL);
    await db.query(`DROP SCHEMA "${nspname.replaceAll('"','""')}" CASCADE`);
  }
  await db.query('CREATE SCHEMA public');
  await db.query(await fs.readFile(path.join(root,'database/init/01-create-schemas.sql'),'utf8'));
  const migrations = (await fs.readdir(path.join(root,'database/migrations')))
    .filter(n => /^\d{3}_.*\.sql$/.test(n) && Number(n.slice(0,3)) <= 86).sort();
  assert.equal(migrations.at(-1), '086_finance_expense_audit.sql');
  for (const name of migrations) {
    await db.query('RESET search_path');
    try { await db.query(await fs.readFile(path.join(root,'database/migrations',name),'utf8')); }
    catch (e) { throw new Error(`real migration ${name}: ${e.message}`, {cause:e}); }
  }
  await db.query('RESET search_path');
  t.diagnostic(`Applied real init + ${migrations.length} main migrations through 086; no 087/outbox`);
  // Общая проверка содержимого обязательна и для старого транспорта без outbox.
  for (const name of (await fs.readdir(path.join(root,'database/migrations'))).filter(n => /^(092|094)_.*\.sql$/.test(n)).sort()) {
    await db.query('RESET search_path');
    await db.query(await fs.readFile(path.join(root,'database/migrations',name),'utf8'));
  }
  process.env.DATABASE_URL = url.href;
  process.env.DEFAULT_COMPANY_ID = company;
  process.env.JWT_SECRET = 'D-integration-fixture-only-not-production';
  process.env.INTERNAL_TOKEN = 'D-internal-fixture-only';
  process.env.INSTAGRAM_COMMENTS_SYNC_MS = '0';
  process.env.INSTAGRAM_MONITOR = 'false';
  process.env.INSTAGRAM_MEDIA_DIR = path.join(root,'../samaya-global-policy-D-media');
  process.env.NODE_ENV = 'test';
  delete process.env.INSTAGRAM_SOCKS_PROXY;
  // Use C's built real salon router for shortcuts/intro acknowledgement,
  // not a fabricated JSON response. No salon index/poller/startup is loaded.
  const express = (await import('express')).default;
  const salonRequire = createRequire(path.join(root,'services/salon-service/package.json'));
  const salonRouter = salonRequire('./dist/routes/ai.js').default;
  const salonPool = salonRequire('./dist/db.js').pool;
  t.after(() => salonPool.end());
  const salonApp = express();
  const salonRequests = [];
  salonApp.use(express.json());
  salonApp.use((req,_res,next) => { salonRequests.push(req.path); next(); });
  salonApp.use('/api/salons/ai',salonRouter);
  salonApp.use((err,_req,res,_next)=>res.status(err.status || 500).json({error:err.message}));
  const salonServer = salonApp.listen(0,'127.0.0.1');
  await new Promise(resolve=>salonServer.once('listening',resolve));
  t.after(()=>new Promise(resolve=>salonServer.close(resolve)));
  const salonBase = `http://127.0.0.1:${salonServer.address().port}`;
  process.env.SALON_SERVICE_URL = salonBase;
  const browserCalls = [];
  mock.module('../src/instagram.js', { defaultExport: {
    initialize: async () => {}, getStatus: () => ({ready:false}),
    sendToThread: async (...args) => { browserCalls.push(args); throw new Error('unexpected browser fallback'); },
  }});
  mock.module('../src/monitor.js', {namedExports:{ Monitor: class {} }});
  mock.module('../src/assistant.js', {namedExports:{ aiStatus: () => ({}), prepareReply: async () => { throw new Error('LLM disabled'); } }});
  const store = await import('../src/store.js');
  const {pool} = store;
  t.after(() => pool.end());
  const graph = await import('../src/graph.js');
  const policy = await import('../src/auto-reply-policy.js');
  const {sendParts} = await import('../src/parts.js');
  const comments = await import('../src/comments.js');
  const {telegramManualProof} = await compileCommonJSImportNode(path.join(root,'services/salon-service/src/ai/telegram-manual-proof.ts'));
  assert.equal(typeof telegramManualProof,'function');
  const posts = [];
  let onMeta;
  globalThis.fetch = async (input, opts = {}) => {
    const u = new URL(String(input));
    if (u.hostname === 'graph.instagram.com' || u.hostname === 'graph.facebook.com') {
      assert.equal(opts.method,'POST');
      assert.equal(opts.headers['X-Instagram-Manual-Proof'],undefined);
      posts.push({url:u.href, body:opts.body});
      if (onMeta) return onMeta(input,opts);
      return {ok:true,status:200,json:async()=>({message_id:`D-${posts.length}`,id:`D-comment-${posts.length}`})};
    }
    if (u.origin === salonBase) return nativeFetch(input,opts);
    throw new Error(`external network disabled in D fixture: ${u.origin}`);
  };
  t.after(() => { globalThis.fetch = nativeFetch; });
  const listen = express.application.listen;
  let app;
  try {
    express.application.listen = () => ({}); // do NOT invoke startup callback
    ({app} = await import('../src/index.js'));
  } finally { express.application.listen = listen; }
  app.listen = listen;
  const server = app.listen(0,'127.0.0.1');
  await new Promise(resolve=>server.once('listening',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const key = new TextEncoder().encode(process.env.JWT_SECRET);
  const jwt = await new SignJWT({type:'access',role:'master',company_id:company,permissions:{'messages.send':true,'messages.view':true}})
    .setProtectedHeader({alg:'HS256'}).setSubject(actor).setIssuedAt().setExpirationTime('5m').sign(key);
  const staff = {Authorization:`Bearer ${jwt}`};
  const internal = {'X-Internal-Token':process.env.INTERNAL_TOKEN};
  async function request(route, body, headers = internal) {
    const binary = Buffer.isBuffer(body);
    const r = await nativeFetch(base+route,{method:'POST',headers:{'Content-Type':binary?'image/jpeg':'application/json',...headers},body:binary?body:JSON.stringify(body)});
    return {status:r.status,body:await r.json()};
  }
  const proof = (route,body,target='outside') => telegramManualProof({companyId:company,actorId:123,chatId:'-100123',messageId:10,targetId:target},route,Buffer.isBuffer(body)?body:JSON.stringify(body));
  async function reset() {
    onMeta = undefined; posts.length = 0; browserCalls.length = 0; salonRequests.length = 0;
    await db.query(`INSERT INTO ai.reply_templates(company_id,topic,title,matcher,body,shortcut) VALUES($1,'d_integration_fixture','D fixture','D fixture only','D actual shortcut','98765432')
      ON CONFLICT(company_id,topic) DO UPDATE SET body=EXCLUDED.body`,[company]);
    process.env.DEFAULT_COMPANY_ID = company;
    await db.query('DELETE FROM instagram.messages');
    await db.query('DELETE FROM instagram.comments');
    await db.query('DELETE FROM instagram.threads');
    await db.query('DELETE FROM ai.thread_intro');
    await db.query(`INSERT INTO ai.channel_settings(company_id,channel,test_mode,test_users) VALUES($1,'instagram',true,ARRAY['allowed','second','third'])
      ON CONFLICT(company_id,channel) DO UPDATE SET test_mode=true,test_users=EXCLUDED.test_users`,[company]);
    await db.query(`INSERT INTO salons.integration_credentials(company_id,provider,token,meta) VALUES($1,'instagram','D-meta-fixture', '{"host":"graph.instagram.com","ig_id":"fixture"}')
      ON CONFLICT(company_id,provider) DO UPDATE SET token=EXCLUDED.token,meta=EXCLUDED.meta`,[company]);
    await db.query(`INSERT INTO instagram.threads(thread_id,company_id,username,ai_draft,ai_draft_at) VALUES
      ('outside',$1,'outside','preserve draft',now()),('allowed',$1,'allowed',null,null),('foreign',$2,'allowed','foreign draft',now())`,[company,foreign]);
    for (const [id,co,user,parent] of [['parent',company,'outside',null],['child',company,'allowed','parent'],['foreign-comment',foreign,'allowed',null],['foreign-child',company,'allowed','foreign-comment']]) {
      await db.query('INSERT INTO instagram.comments(company_id,comment_id,media_id,username,parent_id,commented_at) VALUES($1,$2,\'media\',$3,$4,now())',[co,id,user,parent]);
    }
  }
  async function denied(fn) {
    const before = posts.length;
    const result = await fn();
    assert.equal(result.ok,false,JSON.stringify(result));
    assert.equal(posts.length,before,'denial must not issue a Meta POST');
    return result;
  }
  async function noFalseDelivery(thread='outside') {
    assert.equal((await db.query('SELECT count(*)::int n FROM instagram.messages WHERE thread_id=$1',[thread])).rows[0].n,0);
    assert.equal((await store.getDraft(thread)).ai_draft,'preserve draft');
    assert.equal((await db.query('SELECT count(*)::int n FROM ai.thread_intro')).rows[0].n,0);
  }

  await t.test('real SQL schema exposes UUID, boolean, text[]; actual credentials and store writes work', async()=>{
    await reset();
    const rows = (await db.query(`SELECT column_name,udt_name FROM information_schema.columns WHERE table_schema='ai' AND table_name='channel_settings'`)).rows;
    const types = Object.fromEntries(rows.map(r=>[r.column_name,r.udt_name]));
    assert.equal(types.company_id,'uuid'); assert.equal(types.test_mode,'bool'); assert.equal(types.test_users,'_text');
    assert.equal((await graph.credentials()).token,'D-meta-fixture');
    assert.equal((await policy.autoReplyAllowed('allowed')),true);
    assert.equal((await graph.sendMessage('allowed','actual store')).ok,true);
    await store.saveMessages('allowed',[{from_me:true,body:'actual store',stamp:new Date().toISOString()}]);
    assert.equal((await db.query("SELECT count(*)::int n FROM instagram.messages WHERE thread_id='allowed'")).rows[0].n,1);
  });
  await t.test('internal/body spoof outside whitelist denied with no POST/history/draft/intro mutation', async()=>{
    await reset();
    const r = await request('/api/instagram/send',{thread_id:'outside',message:'deny',manual:true,source:'manual',username:'allowed',author_id:actor});
    assert.notEqual(r.status,200); assert.equal(posts.length,0); assert.equal(browserCalls.length,0);
    await noFalseDelivery();
    assert.notEqual((await request('/api/instagram/threads/outside/draft/send',{})).status,200);
    await noFalseDelivery();
  });
  await t.test('verified staff HTTP outside whitelist is really delivered and persisted', async()=>{
    await reset();
    const r = await request('/api/instagram/send',{thread_id:'outside',message:'staff manual'},staff);
    assert.equal(r.status,200,JSON.stringify(r.body)); assert.equal(posts.length,1);
    assert.equal((await db.query("SELECT body FROM instagram.messages WHERE thread_id='outside'")).rows[0]?.body,'staff manual');
    assert.equal((await store.getDraft('outside')).ai_draft,null);
  });
  await t.test('actual C signer → B receiver → A Graph accepts outside-whitelist TG text and binary', async()=>{
    for (const [route,body] of [['/api/instagram/send',{thread_id:'outside',message:'TG manual'}],['/api/instagram/send-media?thread_id=outside',Buffer.from('fixture-photo')]]) {
      await reset();
      const p = await proof(route.split('?')[0],body);
      const r = await request(route,body,{...internal,'X-Instagram-Manual-Proof':p});
      assert.equal(r.status,200,JSON.stringify(r.body)); assert.equal(posts.length,1);
      assert.equal((await db.query("SELECT count(*)::int n FROM instagram.messages WHERE thread_id='outside'")).rows[0].n,1);
    }
  });
  await t.test('staff and C-signed TG shortcut use real salon SQL route and real sendParts',async()=>{
    const route='/api/instagram/send-shortcut';
    const body={thread_id:'outside',code:'98765432'};
    for (const kind of ['staff','telegram','automatic']) {
      await reset();
      const headers=kind==='staff'?staff:kind==='telegram'?{...internal,'X-Instagram-Manual-Proof':await proof(route,body)}:internal;
      const r=await request(route,body,headers);
      assert.deepEqual(salonRequests,['/api/salons/ai/shortcut/98765432']);
      if(kind==='automatic') {
        assert.notEqual(r.status,200); assert.equal(posts.length,0); await noFalseDelivery();
      } else {
        assert.equal(r.status,200,JSON.stringify(r.body)); assert.equal(posts.length,1);
        assert.equal((await db.query("SELECT body FROM instagram.messages WHERE thread_id='outside'")).rows[0].body,'D actual shortcut');
        assert.equal((await store.getDraft('outside')).ai_draft,null);
      }
    }
  });
  await t.test('blocked shortcut must not replace thread history preview with unsent attachment',async()=>{
    await reset();
    await db.query("UPDATE instagram.threads SET last_body='actual previous inbound',last_at='2026-01-01T00:00:00Z',unread=3 WHERE thread_id='outside'");
    const before=(await db.query("SELECT last_body,last_at,unread FROM instagram.threads WHERE thread_id='outside'")).rows[0];
    const r=await request('/api/instagram/send-shortcut',{thread_id:'outside',code:'98765432'});
    assert.notEqual(r.status,200); assert.equal(posts.length,0); await noFalseDelivery();
    const after=(await db.query("SELECT last_body,last_at,unread FROM instagram.threads WHERE thread_id='outside'")).rows[0];
    assert.deepEqual(after,before,'a denied send cannot create an attachment preview or clear incoming unread state');
  });
  await t.test('staff draft send outside whitelist uses real Graph/store and only then clears draft',async()=>{
    await reset();
    const r=await request('/api/instagram/threads/outside/draft/send',{},staff);
    assert.equal(r.status,200,JSON.stringify(r.body)); assert.equal(posts.length,1);
    assert.equal((await store.getDraft('outside')).ai_draft,null);
    assert.deepEqual((await db.query("SELECT body FROM instagram.messages WHERE thread_id='outside'")).rows,[{body:'preserve draft'}]);
  });
  await t.test('real webhook outside whitelist preserves only actual inbound; no false outbound/draft/intro',async()=>{
    await reset();
    const {handleMessages,replyQueueSize}=await import('../src/webhook.js');
    const r=await handleMessages([{threadId:'outside',fromMe:false,text:'fixture inbound',at:new Date(),type:'text'}]);
    assert.equal(r.saved,1); assert.equal(r.skipped,1); assert.equal(r.queued,0); assert.equal(replyQueueSize(),0);
    assert.equal(posts.length,0); assert.equal(salonRequests.length,0);
    assert.deepEqual((await db.query("SELECT body,from_me FROM instagram.messages WHERE thread_id='outside'")).rows,[{body:'fixture inbound',from_me:false}]);
    assert.equal((await store.getDraft('outside')).ai_draft,'preserve draft');
    assert.equal((await db.query('SELECT count(*)::int n FROM ai.thread_intro')).rows[0].n,0);
  });
  await t.test('wrong proof body/path/target/expired/ordinary access JWT denied before Graph', async()=>{
    await reset();
    const body = {thread_id:'outside',message:'original'};
    const valid = await proof('/api/instagram/send',body);
    const {decodeJwt} = await import('jose');
    const claims = decodeJwt(valid);
    const expired = await new SignJWT({...claims,iat:1,exp:2}).setProtectedHeader({alg:'HS256'}).sign(key);
    for (const [payload,p] of [[{...body,message:'tampered'},valid],[body,await proof('/api/instagram/send-shortcut',body)],[body,await proof('/api/instagram/send',body,'allowed')],[body,expired],[body,jwt]]) {
      assert.equal((await request('/api/instagram/send',payload,{...internal,'X-Instagram-Manual-Proof':p})).status,403);
      assert.equal(posts.length,0);
    }
    await noFalseDelivery();
  });
  await t.test('binary proof binds exact bytes and query target', async()=>{
    await reset();
    const bytes=Buffer.from('fixture-photo'); const p=await proof('/api/instagram/send-media',bytes);
    for (const [route,body] of [['/api/instagram/send-media?thread_id=outside',Buffer.from('changed')],['/api/instagram/send-media?thread_id=allowed',bytes]]) {
      assert.equal((await request(route,body,{...internal,'X-Instagram-Manual-Proof':p})).status,403);
      assert.equal(posts.length,0);
    }
    await noFalseDelivery();
  });
  await t.test('missing policy row, missing/invalid company and null array element fail closed in real PG', async()=>{
    await reset();
    await db.query("DELETE FROM ai.channel_settings WHERE company_id=$1 AND channel='instagram'",[company]);
    await denied(()=>graph.sendMessage('allowed','missing row'));
    await reset();
    await db.query("UPDATE ai.channel_settings SET test_mode=false,test_users=ARRAY[NULL::text] WHERE company_id=$1 AND channel='instagram'",[company]);
    await denied(()=>graph.sendMessage('allowed','invalid array type'));
    for (const value of ['',foreign,'not-a-uuid']) {
      process.env.DEFAULT_COMPANY_ID=value;
      try { await denied(()=>graph.sendMessage('allowed','invalid company')); }
      finally { process.env.DEFAULT_COMPANY_ID=company; }
    }
    await assert.rejects(db.query("UPDATE ai.channel_settings SET test_mode=NULL WHERE company_id=$1",[company]),{code:'23502'});
    await assert.rejects(db.query("UPDATE ai.channel_settings SET test_users='[1,2]' WHERE company_id=$1",[company]),{code:'22P02'});
  });
  await t.test('actual SQL relation failure is denied, not converted to unrestricted mode', async()=>{
    await reset();
    await db.query('ALTER TABLE ai.channel_settings RENAME TO d_policy_unavailable');
    try { await denied(()=>graph.sendMessage('allowed','SQL error')); }
    finally { await db.query('ALTER TABLE ai.d_policy_unavailable RENAME TO channel_settings'); }
  });
  await t.test('foreign thread/comment manual HTTP targets are denied by tenant SQL', async()=>{
    await reset();
    for (const [route,body] of [['/api/instagram/send',{thread_id:'foreign',message:'no'}],['/api/instagram/comments/foreign-comment/reply',{text:'no'}],['/api/instagram/comments/foreign-comment/private',{text:'no'}]]) {
      assert.notEqual((await request(route,body,staff)).status,200); assert.equal(posts.length,0);
    }
    assert.equal((await db.query("SELECT count(*)::int n FROM instagram.messages WHERE thread_id='foreign'")).rows[0].n,0);
  });
  await t.test('public subject→parent binding uses real columns and tenant-scoped SQL', async()=>{
    await reset();
    assert.equal((await comments.replyPublic('child','allowed child reply','fixture')).ok,true);
    assert.match(posts[0].url,/\/parent\/replies\?/);
    posts.length=0;
    await denied(()=>graph.graphCall('POST','foreign-comment/replies',{commentId:'child',query:{message:'spoof parent'}}));
    await denied(()=>comments.replyPublic('foreign-child','foreign parent','fixture'));
    assert.equal((await db.query("SELECT replied_at FROM instagram.comments WHERE company_id=$1 AND comment_id='foreign-child'",[company])).rows[0].replied_at,null);
  });
  await t.test('verified staff public/private comment outside whitelist works with real comment persistence', async()=>{
    await reset();
    for (const suffix of ['reply','private']) {
      const r=await request(`/api/instagram/comments/parent/${suffix}`,{text:'staff comment'},staff);
      assert.equal(r.status,200,JSON.stringify(r.body));
    }
    assert.equal(posts.length,2);
    const row=(await db.query("SELECT replied_at,private_sent_at FROM instagram.comments WHERE company_id=$1 AND comment_id='parent'",[company])).rows[0];
    assert.ok(row.replied_at); assert.ok(row.private_sent_at);
  });

  // No query mock: hold actual credentials SELECT behind a PostgreSQL relation
  // lock, mutate policy/recipient on another connection, then release the read.
  for (const mutation of ['mode','list','username']) {
    await t.test(`${mutation} change during actual credentials SELECT stops pending send`,async()=>{
      await reset();
      if(mutation==='mode') await db.query("UPDATE ai.channel_settings SET test_mode=false WHERE company_id=$1",[company]);
      const target=mutation==='mode'?'outside':'allowed';
      const locker=new pg.Client({connectionString:url.href}); await locker.connect();
      let pending;
      try {
        await locker.query('BEGIN');
        await locker.query('LOCK TABLE salons.integration_credentials IN ACCESS EXCLUSIVE MODE');
        pending=graph.sendMessage(target,'pending credential read');
        let waiting=false;
        for(let i=0;i<100;i++) {
          const q=await db.query("SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid() AND wait_event_type='Lock' AND query LIKE '%SELECT token, meta FROM salons.integration_credentials%'");
          if(q.rowCount){waiting=true;break;} await sleep(10);
        }
        assert.ok(waiting,'real credentials query must be blocked before mutation');
        if(mutation==='mode') await db.query("UPDATE ai.channel_settings SET test_mode=true WHERE company_id=$1",[company]);
        if(mutation==='list') await db.query("UPDATE ai.channel_settings SET test_users=ARRAY['different'] WHERE company_id=$1",[company]);
        if(mutation==='username') await db.query("UPDATE instagram.threads SET username='changed' WHERE thread_id='allowed'");
        await locker.query('COMMIT');
        await denied(()=>pending);
      } finally { await locker.query('ROLLBACK'); await locker.end(); if(pending) await pending; }
    });
    await t.test(`${mutation} change after network failure stops real Graph retry`,async()=>{
      await reset();
      if(mutation==='mode') await db.query("UPDATE ai.channel_settings SET test_mode=false WHERE company_id=$1",[company]);
      onMeta=async()=>{
        if(mutation==='mode') await db.query("UPDATE ai.channel_settings SET test_mode=true WHERE company_id=$1",[company]);
        if(mutation==='list') await db.query("UPDATE ai.channel_settings SET test_users=ARRAY['different'] WHERE company_id=$1",[company]);
        if(mutation==='username') await db.query("UPDATE instagram.threads SET username='changed' WHERE thread_id='allowed'");
        throw new Error('fixture network interruption');
      };
      const r=await graph.sendMessage(mutation==='mode'?'outside':'allowed','retry');
      assert.equal(r.blocked,true); assert.equal(posts.length,1,'no retry POST after DB mutation');
    });
    await t.test(`${mutation} change after multipart first text prevents second part/history`,async()=>{
      await reset();
      if(mutation==='mode') await db.query("UPDATE ai.channel_settings SET test_mode=false WHERE company_id=$1",[company]);
      const target=mutation==='mode'?'outside':'allowed';
      onMeta=async()=>{
        if(mutation==='mode') await db.query("UPDATE ai.channel_settings SET test_mode=true WHERE company_id=$1",[company]);
        if(mutation==='list') await db.query("UPDATE ai.channel_settings SET test_users=ARRAY['different'] WHERE company_id=$1",[company]);
        if(mutation==='username') await db.query("UPDATE instagram.threads SET username='changed' WHERE thread_id='allowed'");
        return {ok:true,status:200,json:async()=>({message_id:'first-only'})};
      };
      const r=await sendParts(target,[{type:'text',text:'first part'},{type:'text',text:'must not send second'}],null);
      assert.equal(r.blocked,true); assert.equal(r.sent,1); assert.equal(posts.length,1);
      assert.deepEqual((await db.query('SELECT body FROM instagram.messages WHERE thread_id=$1',[target])).rows,[{body:'first part'}]);
      if(target==='outside') assert.equal((await store.getDraft(target)).ai_draft,'preserve draft');
      assert.equal((await db.query('SELECT count(*)::int n FROM ai.thread_intro')).rows[0].n,0);
    });
  }
  await t.test('cached and binary multipart media cannot bypass mandatory real DB policy',async()=>{
    await reset();
    await denied(()=>graph.sendMediaMessage('outside',{attachmentId:'cached'},'image',{beforeSend:async()=>true}));
    await denied(()=>graph.sendMediaMessage('outside',{buf:Buffer.from('bytes'),mime:'image/jpeg'},'image'));
    await denied(()=>sendParts('outside',[{type:'text',text:'never written'}],null));
    await noFalseDelivery();
  });
});
