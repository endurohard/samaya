// Opt-in: actual salon router + runtime + migrations + PG, real Instagram
// Graph/parts/store/policy. Only Jev and provider network are synthetic.
import {test,mock} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import Module,{createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import pg from 'pg';
const raw=process.env.INSTAGRAM_SCENARIO_TEST_URL;
const root=fileURLToPath(new URL('../../../',import.meta.url));
function guard(raw){
  const u=new URL(raw);
  assert.equal(u.protocol,'postgresql:');assert.equal(u.hostname,'127.0.0.1');assert.equal(u.port,'55489');
  assert.equal(u.pathname,'/samaya_scenario_transport_test');assert.equal(u.username,'scenario_transport');
  assert.equal(u.password,'');assert.equal(u.search,'');assert.equal(u.hash,'');return u;
}
test('scenario PostgreSQL fixture cannot target production or another scratch DB',()=>{
  const good='postgresql://scenario_transport@127.0.0.1:55489/samaya_scenario_transport_test';
  guard(good);
  for(const bad of [good.replace('55489','5432'),good.replace('127.0.0.1','production'),good+'?host=remote',good.replace('_transport_test','_outbox_test')]) assert.throws(()=>guard(bad));
});
test('real PostgreSQL scenario issuer → authenticated authorize → actual Graph sink → persisted IDs → ACK',{
  skip:!raw&&'set INSTAGRAM_SCENARIO_TEST_URL to dedicated loopback PG',timeout:120_000,
},async t=>{
  const u=guard(raw);
  const db=new pg.Client({connectionString:u.href});await db.connect();t.after(()=>db.end());
  assert.deepEqual((await db.query('SELECT current_database() db,inet_server_port() port,host(inet_server_addr()) host')).rows[0],
    {db:'samaya_scenario_transport_test',port:55489,host:'127.0.0.1'});
  assert.equal((await db.query('SELECT pg_try_advisory_lock(71420989) locked')).rows[0].locked,true);
  for(const {nspname} of (await db.query("SELECT nspname FROM pg_namespace WHERE nspname NOT LIKE 'pg_%' AND nspname <> 'information_schema'")).rows){
    guard(raw);await db.query(`DROP SCHEMA "${nspname.replaceAll('"','""')}" CASCADE`);
  }
  await db.query('CREATE SCHEMA public');
  await db.query(await fsp.readFile(path.join(root,'database/init/01-create-schemas.sql'),'utf8'));
  for(const name of (await fsp.readdir(path.join(root,'database/migrations'))).filter(n=>/^\d{3}_.*\.sql$/.test(n)&&Number(n.slice(0,3))<=88).sort()){
    assert.ok(!name.startsWith('087_'),'durable queue must not be used');
    await db.query('RESET search_path');await db.query(await fsp.readFile(path.join(root,'database/migrations',name),'utf8'));
  }
  // Read-only backend artifact path supports parallel owner testing before
  // parent integration. No build/write/cherry-pick in the backend worktree.
  const backend=process.env.INSTAGRAM_SCENARIO_BACKEND_ROOT || root;
  await db.query('RESET search_path');
  await db.query(await fsp.readFile(path.join(backend,'database/migrations/089_ai_template_scenarios.sql'),'utf8'));
  for (const name of (await fsp.readdir(path.join(backend,'database/migrations'))).filter(n => /^(092|094)_.*\.sql$/.test(n)).sort()) {
    await db.query('RESET search_path');
    await db.query(await fsp.readFile(path.join(backend,'database/migrations',name),'utf8'));
  }
  const company='00000000-0000-4000-8000-000000000091';
  process.env.DATABASE_URL=u.href;process.env.DEFAULT_COMPANY_ID=company;
  process.env.INTERNAL_TOKEN='scenario-local-only';process.env.TYPESAFE_API_KEY='fixture-only';
  process.env.INSTAGRAM_AUTOREPLY='true';process.env.JWT_SECRET='scenario-local-only-jwt-secret-at-least-32';
  const req=createRequire(path.join(backend,'services/salon-service/package.json'));
  const ts=req('typescript');
  const oldTS=Module._extensions['.ts'];
  Module._extensions['.ts']=(mod,filename)=>{
    const code=ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText;
    mod._compile(code,filename);
  };
  t.after(()=>{if(oldTS)Module._extensions['.ts']=oldTS;else delete Module._extensions['.ts'];});
  const salonRouter=req(path.join(backend,'services/salon-service/src/routes/ai.ts')).default;
  const salonPool=req(path.join(backend,'services/salon-service/src/db.ts')).pool;t.after(()=>salonPool.end());
  const express=(await import('express')).default;
  const app=express();app.use(express.json());app.use('/api/salons/ai',salonRouter);
  app.use((err,_req,res,_next)=>res.status(err.statusCode||err.status||400).json({ok:false,code:err.code,message:err.message}));
  const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
  t.after(()=>new Promise(r=>server.close(r)));
  const base=`http://127.0.0.1:${server.address().port}`;process.env.SALON_SERVICE_URL=base;
  const store=await import('../src/store.js');t.after(()=>store.pool.end());
  const {sendMessage}=await import('../src/graph.js');const {sendParts}=await import('../src/parts.js');
  const {confirmScenarioDelivery}=await import('../src/scenario-delivery.js');
  const nativeFetch=globalThis.fetch;const posts=[];let onProvider=async()=>{};
  globalThis.fetch=async(url,opts={})=>{
    const host=new URL(String(url)).hostname;
    if(host==='127.0.0.1')return nativeFetch(url,opts);
    if(host==='graph.instagram.com'){
      posts.push(opts.body);await onProvider();
      return {ok:true,status:200,json:async()=>({message_id:`provider-${posts.length}`})};
    }
    if(host.includes('typesafe'))return {ok:true,json:async()=>({answers:{theme:{choice:'scenario_fixture',confidence:0.99}}})};
    throw new Error('External network blocked: '+host);
  };t.after(()=>{globalThis.fetch=nativeFetch;mock.restoreAll();});
  async function http(route,body){const r=await nativeFetch(base+'/api/salons/ai'+route,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer scenario-local-only'},body:JSON.stringify(body)});return {status:r.status,body:await r.json()};}
  let template;
  const variant=(city,text)=>({city,matcher:'Вопрос об услуге',enabled:true,autosend:true,test_exempt:true,steps:[{type:'text',text,after:'stop'}]});
  async function reset(parts=['Approved Moscow']){
    posts.length=0;onProvider=async()=>{};process.env.DEFAULT_COMPANY_ID=company;
    await db.query('TRUNCATE ai.scenario_flows,ai.scenario_deliveries,ai.template_scenarios,ai.dialog_scenario,ai.reply_log,instagram.messages,instagram.threads,ai.reply_templates CASCADE');
    template=(await db.query(`INSERT INTO ai.reply_templates(company_id,topic,title,matcher,body,enabled,autosend) VALUES($1,'scenario_fixture','Fixture','Услуга','Legacy',true,true) RETURNING id`,[company])).rows[0].id;
    const variants=[{...variant('moscow','unused'),steps:parts.map((text,i)=>({type:'text',text,after:i===parts.length-1?'stop':'auto'}))},variant('kaspiysk','Approved Kaspiysk')];
    await db.query('INSERT INTO ai.template_scenarios(company_id,template_id,version,variants) VALUES($1,$2,1,$3::jsonb)',[company,template,JSON.stringify(variants)]);
    await db.query(`INSERT INTO instagram.threads(thread_id,company_id,username) VALUES('123',$1,'outside')`,[company]);
    await db.query(`INSERT INTO ai.channel_settings(company_id,channel,test_mode,test_users) VALUES($1,'instagram',true,'{}') ON CONFLICT(company_id,channel) DO UPDATE SET test_mode=true,test_users='{}'`,[company]);
    await db.query(`INSERT INTO salons.integration_credentials(company_id,provider,token,meta) VALUES($1,'instagram','fixture',$2::jsonb) ON CONFLICT(company_id,provider) DO UPDATE SET token='fixture',meta=EXCLUDED.meta`,[company,JSON.stringify({host:'graph.instagram.com'})]);
  }
  async function issue(){const d=await http('/reply',{text:'Расскажите об услуге в Москве',thread_id:'123',channel:'instagram',scenario_only:true});assert.equal(d.status,200,JSON.stringify(d));assert.equal(d.body.action,'sent',JSON.stringify(d));assert.ok(d.body.scenario_delivery?.permit);return d.body;}
  await t.test('approved current Moscow decision delivers and advances only after actual persisted provider IDs',async()=>{
    await reset();const d=await issue();
    assert.equal((await db.query('SELECT count(*)::int n FROM ai.scenario_flows')).rows[0].n,0);
    const sent=await sendParts('123',d.reply_parts,null,{scenario:d.scenario_delivery});assert.equal(sent.ok,true,JSON.stringify(sent));
    assert.equal(posts.length,1);assert.deepEqual(sent.provider_ids,['provider-1']);
    assert.equal((await db.query('SELECT ig_id FROM instagram.messages WHERE from_me')).rows[0].ig_id,'provider-1');
    assert.equal(await confirmScenarioDelivery('123',d.scenario_delivery.permit,d.reply_parts,sent.provider_ids),true);
    assert.equal((await db.query('SELECT count(*)::int n FROM ai.scenario_flows')).rows[0].n,1);
    assert.equal((await sendParts('123',d.reply_parts,null,{scenario:d.scenario_delivery})).blocked,true);
    assert.equal(posts.length,1);
  });
  await t.test('real webhook queue executes approved outside-whitelist runtime and acknowledges actual stored send',async()=>{
    await reset();
    process.env.INSTAGRAM_REPLY_DELAY_MS='1';process.env.INSTAGRAM_REPLY_JITTER_MS='0';
    const {handleMessages,replyQueueSize}=await import('../src/webhook.js');
    const stats=await handleMessages([{threadId:'123',fromMe:false,text:'Расскажите об услуге в Москве',type:'text',at:new Date()}]);
    assert.equal(stats.queued,1);
    const until=Date.now()+5000;
    do {await new Promise(r=>setTimeout(r,20));} while(replyQueueSize() && Date.now()<until);
    assert.equal(replyQueueSize(),0);assert.equal(posts.length,1);
    assert.equal((await db.query('SELECT count(*)::int n FROM ai.scenario_flows')).rows[0].n,1);
    assert.equal((await db.query('SELECT ig_id FROM instagram.messages WHERE from_me')).rows[0].ig_id,'provider-1');
  });
  await t.test('concurrent use of one permit causes exactly one actual POST',async()=>{
    await reset();const d=await issue();const opts={scenario:{...d.scenario_delivery,part_index:0}};
    const results=await Promise.all([sendMessage('123','Approved Moscow',opts),sendMessage('123','Approved Moscow',opts)]);
    assert.equal(results.filter(r=>r.ok).length,1);assert.equal(results.filter(r=>r.blocked).length,1);assert.equal(posts.length,1);
  });
  await t.test('revocation while credentials are read prevents actual POST',async()=>{
    await reset();const d=await issue();const query=store.pool.query.bind(store.pool);
    const hook=mock.method(store.pool,'query',async(sql,...args)=>{
      const r=await query(sql,...args);
      if(sql.includes('integration_credentials'))await db.query(`UPDATE ai.template_scenarios SET variants=jsonb_set(variants,'{0,test_exempt}','false') WHERE template_id=$1`,[template]);
      return r;
    });
    try{assert.equal((await sendParts('123',d.reply_parts,null,{scenario:d.scenario_delivery})).blocked,true);assert.equal(posts.length,0);}finally{hook.mock.restore();}
  });
  await t.test('revocation between real parts stops remainder, no flow advancement',async()=>{
    await reset(['first','second']);const d=await issue();
    onProvider=async()=>{await db.query('UPDATE ai.reply_templates SET autosend=false WHERE id=$1',[template]);};
    const r=await sendParts('123',d.reply_parts,null,{scenario:d.scenario_delivery});assert.equal(r.blocked,true);assert.equal(r.sent,1);assert.equal(posts.length,1);
    assert.equal((await db.query('SELECT count(*)::int n FROM ai.scenario_flows')).rows[0].n,0);
  });
  await t.test('forged, altered text/city, absent payload, foreign company, wrong recipient, expired proof all deny',async()=>{
    await reset();const d=await issue();const good={permit:d.scenario_delivery.permit,company_id:company,channel:'instagram',thread_id:'123',recipient_id:'123',part_index:0,payload:{type:'text',text:'Approved Moscow'},consume:true};
    for(const bad of [{...good,permit:'b'.repeat(64)},{...good,payload:{type:'text',text:'Approved Kaspiysk'}},{...good,payload:undefined},{...good,company_id:'00000000-0000-4000-8000-000000000092'},{...good,recipient_id:'456'},{...good,thread_id:'456'}])assert.notEqual((await http('/scenario-authorize',bad)).status,200);
    await db.query(`UPDATE ai.scenario_deliveries SET expires_at=clock_timestamp()-interval '1 second'`);
    assert.equal((await sendMessage('123','Approved Moscow',{scenario:{...d.scenario_delivery,part_index:0}})).blocked,true);assert.equal(posts.length,0);
  });
});
