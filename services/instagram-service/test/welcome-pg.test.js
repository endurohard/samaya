import {test,mock} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import Module,{createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import pg from 'pg';
const raw=process.env.INSTAGRAM_WELCOME_TEST_URL;
const root=fileURLToPath(new URL('../../../',import.meta.url));
function guard(raw){
  const u=new URL(raw);
  assert.equal(u.protocol,'postgresql:');assert.equal(u.hostname,'127.0.0.1');assert.equal(u.port,'55629');
  assert.equal(u.pathname,'/samaya_greeting_test');assert.equal(u.username,'atomic_fixture');
  assert.equal(u.password,'');assert.equal(u.search,'');assert.equal(u.hash,'');return u;
}
test('фикстура не может затронуть другую БД',()=>{
  const good='postgresql://atomic_fixture@127.0.0.1:55629/samaya_greeting_test';
  guard(good);
  for(const bad of [good.replace('55629','5432'),good.replace('127.0.0.1','production'),good+'?host=remote',good.replace('_greeting_test','_outbox_test')]) assert.throws(()=>guard(bad));
});
test('Приветствие: webhook → очередь → salon → Graph → PG',{
  skip:!raw&&'set INSTAGRAM_WELCOME_TEST_URL to dedicated loopback PG',timeout:120_000,
},async t=>{
  const u=guard(raw);
  const db=new pg.Client({connectionString:u.href});await db.connect();t.after(()=>db.end());
  assert.deepEqual((await db.query('SELECT current_database() db,inet_server_port() port,host(inet_server_addr()) host')).rows[0],
    {db:'samaya_greeting_test',port:55629,host:'127.0.0.1'});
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
  const backend=root;
  await db.query('RESET search_path');
  await db.query(await fsp.readFile(path.join(backend,'database/migrations/089_ai_template_scenarios.sql'),'utf8'));
  await db.query(await fsp.readFile(path.join(root,'database/migrations/092_ai_service_control.sql'),'utf8'));
  const migration=path.join(root,'database/migrations/093_instagram_welcome.sql');
  await db.query(await fsp.readFile(migration,'utf8'));
  await db.query(await fsp.readFile(path.join(root,'database/migrations/094_ai_retired_replies.sql'),'utf8'));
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
  let choice='hours',confidence=0.99;
  const nativeFetch=globalThis.fetch;const posts=[];let onProvider=async()=>{};
  globalThis.fetch=async(url,opts={})=>{
    const host=new URL(String(url)).hostname;
    if(host==='127.0.0.1')return nativeFetch(url,opts);
    if(host==='graph.instagram.com'){
      posts.push(opts.body);const result=await onProvider();
      return {ok:true,status:200,json:async()=>result??({message_id:`provider-${posts.length}`})};
    }
    if(host.includes('typesafe'))return {ok:true,json:async()=>({answers:{theme:{choice,confidence}}})};
    throw new Error('External network blocked: '+host);
  };t.after(()=>{globalThis.fetch=nativeFetch;mock.restoreAll();});
  process.env.INSTAGRAM_REPLY_DELAY_MS='25';process.env.INSTAGRAM_REPLY_JITTER_MS='0';
  const {handleMessages,replyQueueSize}=await import('../src/webhook.js');
  const {parseWebhook,sendMessage}=await import('../src/graph.js');
  const hello='Здравствуйте! Рады вас видеть 💖 Подскажите, что вас интересует — услуга, стоимость или запись?';
  const msg=(mid,text='Когда открыто?',timestamp=Date.now()-500)=>parseWebhook({entry:[{messaging:[{timestamp,sender:{id:'123'},recipient:{id:'987'},message:{mid,text}}]}]})[0];
  async function drain(){
    for(let n=0;n<500&&replyQueueSize();n++)await new Promise(r=>setTimeout(r,15));
    assert.equal(replyQueueSize(),0);
  }
  const texts=()=>posts.map(p=>JSON.parse(p).message.text);
  async function reset(){
    posts.length=0;onProvider=async()=>{};process.env.DEFAULT_COMPANY_ID=company;
    await db.query('TRUNCATE ai.scenario_flows,ai.scenario_deliveries,ai.template_scenarios,ai.dialog_scenario,ai.reply_log,instagram.messages,instagram.threads,ai.reply_templates CASCADE');
    await db.query(`INSERT INTO instagram.threads(thread_id,company_id,username) VALUES('123',$1,'outside')`,[company]);
    await db.query(`INSERT INTO ai.channel_settings(company_id,channel,test_mode,test_users) VALUES($1,'instagram',true,'{}') ON CONFLICT(company_id,channel) DO UPDATE SET test_mode=true,test_users='{}'`,[company]);
    await db.query(`INSERT INTO salons.integration_credentials(company_id,provider,token,meta) VALUES($1,'instagram','fixture',$2::jsonb) ON CONFLICT(company_id,provider) DO UPDATE SET token='fixture',meta=EXCLUDED.meta`,[company,JSON.stringify({host:'graph.instagram.com'})]);
    await db.query(`DELETE FROM ai.welcome_settings`);
    await db.query('TRUNCATE instagram.welcome_claims');
    await db.query(`INSERT INTO ai.reply_templates(company_id,topic,title,matcher,body,enabled,autosend) VALUES($1,'greeting','Приветствие','Приветствие',$2,true,true)`,[company,hello]);
    await db.query(`INSERT INTO ai.welcome_settings(company_id,enabled,approved_body,updated_by) VALUES($1,true,$2,gen_random_uuid())`,[company,hello]);
  }
  await t.test('вне списка — только приветствие, вопрос и черновик остаются',async()=>{
    await reset();await store.saveDraft('123','Черновик',false);
    await handleMessages([msg('a')]);await drain();assert.deepEqual(texts(),[hello]);
    assert.equal((await store.getDraft('123')).ai_draft,'Черновик');
    assert.equal((await db.query('SELECT incoming FROM ai.reply_log')).rows[0].incoming,'Когда открыто?');
    assert.equal((await db.query('SELECT ig_id FROM instagram.messages WHERE from_me')).rows[0].ig_id,'provider-1');
  });
  async function hours(){
    await reset();choice='hours';confidence=0.99;
    await db.query(`UPDATE ai.channel_settings SET test_users=ARRAY['outside'] WHERE company_id=$1`,[company]);
    await db.query(`INSERT INTO ai.reply_templates(company_id,topic,title,matcher,body,enabled,autosend) VALUES($1,'hours','Время','Время','Здравствуйте! Работаем ежедневно.',true,true)`,[company]);
  }
  await t.test('разрешённый ответ объединяется без второго приветствия',async()=>{
    await hours();await handleMessages([msg('h')]);await drain();
    assert.deepEqual(texts(),[hello+'\n\nРаботаем ежедневно.']);
  });
  await t.test('отдельно разрешённый сценарий вне списка — точные части и подтверждённый flow',async()=>{
    await reset();choice='scenario_fixture';
    const template=(await db.query(`INSERT INTO ai.reply_templates(company_id,topic,title,matcher,body,enabled,autosend) VALUES($1,'scenario_fixture','Услуга','Услуга','Legacy',true,true) RETURNING id`,[company])).rows[0].id;
    const variants=[{city:'moscow',matcher:'Вопрос об услуге',enabled:true,autosend:true,test_exempt:true,
      steps:[{type:'text',text:'Здравствуйте! Услуга',after:'auto'},{type:'text',text:'Вторая часть',after:'stop'}]}];
    await db.query('INSERT INTO ai.template_scenarios(company_id,template_id,version,variants) VALUES($1,$2,1,$3::jsonb)',[company,template,JSON.stringify(variants)]);
    await handleMessages([msg('f','Расскажите об услуге в Москве')]);await drain();
    assert.deepEqual(texts(),[hello+'\n\nУслуга','Вторая часть']);
    assert.equal((await db.query('SELECT * FROM ai.scenario_flows')).rowCount,1);
  });
  await t.test('вложение без текста — только приветствие, без потери черновика',async()=>{
    await reset();await store.saveDraft('123','Черновик',false);
    await handleMessages([{...msg('pic',''),type:'image'}]);await drain();
    assert.deepEqual(texts(),[hello]);assert.equal((await store.getDraft('123')).ai_draft,'Черновик');
  });
  await t.test('четыре FAQ исключают приветствие, но не разрешённый ответ',async()=>{
    for (const q of ['Лазерная липосакция подбородка(овала лица) сколько стоит ? 🌷','Хочу узнать стоимость лазерной липосакции 🌼',
      'Лазерная липосакция ‼️НОГ‼️','Лазерная липосакция холки - подробнее ‼️']) {
      await reset();await handleMessages([msg('faq',q)]);await drain();assert.deepEqual(texts(),[]);
    }
    await hours();await db.query("UPDATE ai.reply_templates SET body='Открыто' WHERE topic='hours'");
    await handleMessages([msg('faq','Хочу узнать стоимость лазерной липосакции 🌼')]);await drain();assert.deepEqual(texts(),['Открыто']);
  });
  await t.test('пауза по входящим; границы и выключение',async()=>{
    for (const [days,idle,expected] of [[6,7,false],[8,7,true],[2,1,true],[364,365,false],[8,0,false],[400,366,false]]) {
      await reset();
      if(idle<1||idle>365){await assert.rejects(db.query('UPDATE ai.welcome_settings SET idle_days=$1',[idle]),{code:'23514'});continue;}
      await db.query('UPDATE ai.welcome_settings SET idle_days=$1',[idle]);
      await store.saveMessages('123',[{mid:'prev',from_me:false,body:'старое',stamp:new Date(Date.now()-days*86400000).toISOString()}]);
      await handleMessages([msg('new')]);await drain();assert.deepEqual(texts(),expected?[hello]:[]);
    }
    await reset();
    await store.saveMessages('123',[{from_me:true,body:'старое',stamp:new Date(Date.now()-6*86400000).toISOString()}]);
    await handleMessages([msg('after-outgoing')]);await drain();assert.deepEqual(texts(),[hello]);
    for(const sql of ['DELETE FROM ai.welcome_settings','DELETE FROM ai.channel_settings','UPDATE ai.welcome_settings SET enabled=false',
      'UPDATE ai.reply_templates SET enabled=false','UPDATE ai.reply_templates SET autosend=false',"UPDATE ai.reply_templates SET body='Подмена'"]) {
      await reset();await db.query(sql);await handleMessages([msg('new')]);await drain();assert.deepEqual(texts(),[],sql);
    }
  });
  await t.test('эхо, просроченное, без MID, без времени и уже отвеченное',async()=>{
    for(const batch of [[{...msg('out'),fromMe:true}],[msg('old','Старое',Date.now()-3600000)],[msg(null)],[msg('no-time','?',null)],
      [msg('in'),{...msg('out','Здравствуйте',Date.now()),fromMe:true}]]) {
      await reset();await handleMessages(batch);await drain();assert.deepEqual(texts(),[]);
    }
  });
  await t.test('конкурентная пачка, повтор MID и неизвестный сетевой исход',async()=>{
    await reset();onProvider=async()=>{throw new Error('timeout');};
    await Promise.all([handleMessages([msg('a')]),handleMessages([msg('b','И где?')])]);await drain();
    assert.deepEqual(texts(),[hello]);
    assert.equal((await handleMessages([msg('a','повтор')])).saved,0);
    await handleMessages([msg('c','Ещё вопрос')]);await drain();assert.deepEqual(texts(),[hello]);
    assert.equal((await db.query('SELECT * FROM instagram.messages WHERE from_me')).rowCount,0);
  });
  await t.test('конкурентный захват и подмена на реальном Graph sink',async()=>{
    const {prepareWelcome}=await import('../src/welcome.js');
    await reset();const batch=[await store.saveMessages('123',[{mid:'a',body:'Вопрос',stamp:new Date().toISOString()}])];
    const one=await prepareWelcome('123',batch),two=await prepareWelcome('123',batch);
    for(const [id,text,token] of [['123',hello+' чужой текст',one],['456',hello,one],['123',hello,{...one}]]) {
      assert.equal((await sendMessage(id,text,{welcome:token})).blocked,true);
    }
    const sent=await Promise.all([one,two].map(welcome=>sendMessage('123',hello,{welcome})));
    assert.equal(sent.filter(r=>r.ok).length,1);assert.deepEqual(texts(),[hello]);
  });
  await t.test('отзыв во время чтения credentials',async()=>{
    await reset();const query=store.pool.query.bind(store.pool);
    const hook=mock.method(store.pool,'query',async(sql,...rest)=>{
      const r=await query(sql,...rest);
      if(sql.includes('integration_credentials'))await db.query("UPDATE ai.reply_templates SET body='Другой текст'");
      return r;
    });
    try {await handleMessages([msg('a')]);await drain();assert.deepEqual(texts(),[]);}
    finally {hook.mock.restore();}
  });
  await t.test('низкая уверенность оставляет ответ черновиком',async()=>{
    await hours();confidence=0.7;await handleMessages([msg('draft')]);await drain();
    assert.deepEqual(texts(),[hello]);assert.match((await store.getDraft('123')).ai_draft,/ежедневно/);
  });
  await t.test('отзыв допуска основной темы или whitelist во время credentials',async()=>{
    for (const sql of ["UPDATE ai.reply_templates SET autosend=false WHERE topic='hours'", "UPDATE ai.channel_settings SET test_users='{}'"]) {
      await hours();const query=store.pool.query.bind(store.pool);
      const hook=mock.method(store.pool,'query',async(statement,...params)=>{
        const r=await query(statement,...params);
        if(statement.includes('integration_credentials'))await db.query(sql);
        return r;
      });
      try {await handleMessages([msg('revoke')]);await drain();assert.deepEqual(texts(),[]);}
      finally {hook.mock.restore();}
    }
  });
  await t.test('без MID ответа склейка не снимает черновик и не подтверждает доставку',async()=>{
    await hours();onProvider=async()=>({});await store.saveDraft('123','Черновик',false);
    await handleMessages([msg('unknown')]);await drain();
    assert.deepEqual(texts(),[hello+'\n\nРаботаем ежедневно.']);
    assert.equal((await store.getDraft('123')).ai_draft,'Черновик');
    assert.equal((await db.query('SELECT * FROM instagram.messages WHERE from_me')).rowCount,0);
  });
  await t.test('самостоятельная тема greeting не дублирует текст и не снимает чужой черновик',async()=>{
    await hours();choice='greeting';await store.saveDraft('123','Черновик',false);
    await handleMessages([msg('g','Здравствуйте')]);await drain();
    assert.deepEqual(texts(),[hello]);assert.equal((await store.getDraft('123')).ai_draft,'Черновик');
  });
});
