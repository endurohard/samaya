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
  let history='new', mids=[], historyRead=false;
  const nativeFetch=globalThis.fetch;const posts=[];let onProvider=async()=>{};
  globalThis.fetch=async(url,opts={})=>{
    const host=new URL(String(url)).hostname;
    if(host==='127.0.0.1')return nativeFetch(url,opts);
    if(host==='graph.instagram.com'){
      if(opts.method==='GET') {
        const u=new URL(String(url));
        const reply=data=>({ok:true,status:200,json:async()=>data});
        const older={id:'june',from:{id:'987'}};
        if(u.pathname.endsWith('/messages')) {
          historyRead=true;
          if(u.searchParams.get('after')!=='cursor'||history==='unavailable')return reply({});
          return reply({data:history==='paged'?[older]:[],paging:{next:'https://graph.instagram.com/more?after=cursor',cursors:{after:'cursor'}}});
        }
        if(!u.pathname.endsWith('/me/conversations')||u.searchParams.get('user_id')!=='123')return reply({});
        const data=mids.map(id=>({id,from:{id:'123'}}));
        if(history==='old')data.push(older);
        if(history==='missing')data.pop();
        if(history==='error')return {ok:false,status:403,json:async()=>({error:{code:10}})};
        return reply({data:[{id:'thread',participants:{data:[{id:'987'},{id:history==='wrong'?'456':'123'}]},
          messages:{data,paging:{next:'https://graph.instagram.com/thread/messages?after=cursor',cursors:{after:'cursor'}}}}]});
      }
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
  const msg=(mid,text='Когда открыто?',timestamp=Date.now()-500)=>{if(mid)mids.push(mid);return parseWebhook({entry:[{messaging:[{timestamp,sender:{id:'123'},recipient:{id:'987'},message:{mid,text}}]}]})[0];};
  async function drain(){
    for(let n=0;n<500&&replyQueueSize();n++)await new Promise(r=>setTimeout(r,15));
    assert.equal(replyQueueSize(),0);
  }
  const texts=()=>posts.map(p=>JSON.parse(p).message.text);
  async function reset(){
    mids=[];history='new';historyRead=false;posts.length=0;onProvider=async()=>{};process.env.DEFAULT_COMPANY_ID=company;
    await db.query('TRUNCATE ai.scenario_flows,ai.scenario_deliveries,ai.template_scenarios,ai.dialog_scenario,ai.reply_log,instagram.messages,instagram.threads,ai.reply_templates CASCADE');
    await db.query(`INSERT INTO instagram.threads(thread_id,company_id,username) VALUES('123',$1,'outside')`,[company]);
    await db.query(`INSERT INTO ai.channel_settings(company_id,channel,test_mode,test_users) VALUES($1,'instagram',true,'{}') ON CONFLICT(company_id,channel) DO UPDATE SET test_mode=true,test_users='{}'`,[company]);
    await db.query(`INSERT INTO salons.integration_credentials(company_id,provider,token,meta) VALUES($1,'instagram','fixture',$2::jsonb) ON CONFLICT(company_id,provider) DO UPDATE SET token='fixture',meta=EXCLUDED.meta`,[company,JSON.stringify({host:'graph.instagram.com'})]);
    await db.query(`DELETE FROM ai.welcome_settings`);
    await db.query('TRUNCATE instagram.welcome_claims');
    await db.query(`INSERT INTO ai.reply_templates(company_id,topic,title,matcher,body,enabled,autosend) VALUES($1,'greeting','Приветствие','Приветствие',$2,true,true)`,[company,hello]);
    await db.query(`INSERT INTO ai.welcome_settings(company_id,enabled,approved_body,updated_by) VALUES($1,true,$2,gen_random_uuid())`,[company,hello]);
  }
  for(const mode of ['old','paged','missing','wrong','error','unavailable']) {
    await t.test(`CRM пустая, Meta не подтверждает первый контакт: ${mode}`,async()=>{
      await reset();history=mode;
      await handleMessages([msg('current')]);await drain();
      assert.deepEqual(texts(),[]);
      assert.equal((await db.query('SELECT * FROM instagram.welcome_claims')).rowCount,0);
    });
  }
  await t.test('старая переписка: greeting Jev не обходит Meta, разрешённый ответ остаётся',async()=>{
    await hours();choice='greeting';history='old';
    await handleMessages([msg('g','Здравствуйте')]);await drain();assert.deepEqual(texts(),[]);
    await hours();history='old';await handleMessages([msg('h')]);await drain();
    assert.deepEqual(texts(),['Здравствуйте! Работаем ежедневно.']);
  });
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
  await t.test('Contour Lift: одно сообщение, только точная доставка открывает продолжение по городу',async()=>{
    await hours();choice='contour_lift';
    const {contextualContourCity,CONTOUR_CITY_CONTEXT_SQL}=req(path.join(backend,'services/salon-service/src/ai/contour-city.ts'));
    const context=()=>contextualContourCity(company,'instagram','123','Москва');
    await db.query(`INSERT INTO ai.reply_templates(company_id,topic,title,matcher,body,enabled,autosend)
      VALUES($1,'contour_lift','Contour Lift','Contour Lift','Стоимость {цена:contour_lift}',true,true)`,[company]);
    await handleMessages([msg('contour','Сколько стоит Contour Lift?')]);await drain();
    const {reply}=(await db.query("SELECT reply FROM ai.reply_log WHERE topic='contour_lift' AND action='sent'")).rows[0];
    assert.match(reply,/город/iu);
    assert.deepEqual(texts(),[hello+'\n\n'+reply]);
    const expected={topic:'contour_lift',previousQuestion:reply,expectedField:'city'};
    assert.deepEqual(await context(),expected);
    for(const sql of [
      "UPDATE instagram.messages SET body='лишнее'||body WHERE from_me",
      "UPDATE instagram.messages SET body=replace(body,chr(10)||chr(10),chr(10)) WHERE from_me",
      "UPDATE instagram.messages SET author_name='Менеджер' WHERE from_me",
      "UPDATE instagram.messages SET ig_id='  ' WHERE from_me",
      "UPDATE instagram.messages SET ig_id='123_0123456789abcdef0123' WHERE from_me",
      "UPDATE instagram.messages SET ig_id='dm:'||repeat('a',64) WHERE from_me",
      "UPDATE instagram.messages SET sent_at=(SELECT created_at FROM ai.reply_log) WHERE from_me",
      "UPDATE instagram.messages SET created_at=(SELECT claimed_at FROM instagram.welcome_claims) WHERE from_me",
      "UPDATE instagram.welcome_claims SET claimed_at=(SELECT created_at FROM ai.reply_log)",
      "UPDATE instagram.welcome_claims SET thread_id='456'",
      "UPDATE ai.welcome_settings SET approved_body='Подмена'",
      "INSERT INTO instagram.messages(ig_id,company_id,thread_id,from_me,body,sent_at) SELECT 'later',company_id,thread_id,true,'Другой ответ',clock_timestamp() FROM instagram.threads",
    ]) {
      await db.query('BEGIN');
      try {
        assert.equal((await db.query(sql)).rowCount,1);
        const result=await db.query(CONTOUR_CITY_CONTEXT_SQL,[company,'instagram','123']);
        assert.equal(result.rows[0].delivered,false,sql);
      }
      finally {await db.query('ROLLBACK');}
    }
    await db.query('UPDATE instagram.messages SET body=$1 WHERE from_me',[reply]);
    await db.query('DELETE FROM instagram.welcome_claims');
    assert.deepEqual(await context(),expected);
  });
  for(const [exempt,old] of [[false,false],[true,false],[true,true]]) await t.test(`сценарий вне списка: test_exempt=${exempt}, история=${old}`,async()=>{
    await reset();choice='scenario_fixture';if(old) history='old';
    const template=(await db.query(`INSERT INTO ai.reply_templates(company_id,topic,title,matcher,body,enabled,autosend) VALUES($1,'scenario_fixture','Услуга','Услуга','Legacy',true,true) RETURNING id`,[company])).rows[0].id;
    const variants=[{city:'moscow',matcher:'Вопрос об услуге',enabled:true,autosend:true,test_exempt:exempt,
      steps:[{type:'text',text:'Здравствуйте! Услуга',after:'auto'},{type:'text',text:'Вторая часть',after:'stop'}]}];
    await db.query('INSERT INTO ai.template_scenarios(company_id,template_id,version,variants) VALUES($1,$2,1,$3::jsonb)',[company,template,JSON.stringify(variants)]);
    await handleMessages([msg('f','Расскажите об услуге в Москве')]);await drain();
    assert.equal((await db.query('SELECT topic FROM ai.reply_log')).rows[0].topic,choice);
    assert.deepEqual(texts(),exempt?[old?'Здравствуйте! Услуга':hello+'\n\nУслуга','Вторая часть']:[hello]);
    assert.equal((await db.query('SELECT * FROM ai.scenario_flows')).rowCount,exempt?1:0);
    if(!exempt) assert.equal((await db.query('SELECT * FROM ai.scenario_deliveries')).rowCount,0);
  });
  for(const [greet,change,unsafe=false] of [[false,false],[true,false],[true,true],[false,false,true],[true,false,true]]) {
    await t.test(`Contour Lift price: Москва, приветствие=${greet}, смена цены перед Graph=${change}, лишняя цифра=${unsafe}`,async()=>{
      await reset();choice='contour_lift';confidence=0.99;
      if(!greet) await db.query('UPDATE ai.welcome_settings SET enabled=false WHERE company_id=$1',[company]);
      await db.query(`INSERT INTO ai.price_zones(company_id,zone_key,title,by_weight,price_kaspiysk,price_moscow,enabled)
        VALUES($1,'contour_lift','Contour Lift',false,300000,400000,true)`,[company]);
      const template=(await db.query(`INSERT INTO ai.reply_templates(company_id,topic,title,matcher,body,enabled,autosend)
        VALUES($1,'contour_lift','Contour Lift','Contour Lift','Старый ответ',true,true) RETURNING id`,[company])).rows[0].id;
      const variants=[{city:'moscow',matcher:'Стоимость Contour Lift',enabled:true,autosend:true,test_exempt:true,
        steps:[{type:'price',zone_key:'contour_lift',text:unsafe?'Стоимость Contour Lift — 1{price}':'Стоимость Contour Lift — {price}',after:'stop'}]}];
      await db.query('INSERT INTO ai.template_scenarios(company_id,template_id,version,variants) VALUES($1,$2,1,$3::jsonb)',[company,template,JSON.stringify(variants)]);
      const expected=(greet?hello+'\n\n':'')+'Стоимость Contour Lift — 400 000 ₽';
      const transport=globalThis.fetch,events=[];
      globalThis.fetch=async(url,opts)=>{
        const {pathname,hostname}=new URL(url);
        if(hostname==='graph.instagram.com' && opts.method==='POST') events.push('Graph');
        const consume=pathname.endsWith('/scenario-authorize')&&JSON.parse(opts.body).consume;
        // Меняем прайс после предварительной проверки, перед расходованием permit.
        if(change&&consume) events.push((await db.query(`UPDATE ai.price_zones SET price_moscow=410000
          WHERE company_id=$1 AND zone_key='contour_lift' AND price_moscow=400000`,[company])).rowCount);
        const response=await transport(url,opts);
        if(consume) events.push(`authorize:${response.status}`);
        if(pathname.endsWith('/scenario-delivered')) events.push(`ack:${response.status}`);
        return response;
      };
      try {
        await handleMessages([msg('price','Сколько стоит Contour Lift в Москве?')]);await drain();
      } finally {
        globalThis.fetch=transport;
        await db.query(`DELETE FROM ai.price_zones WHERE company_id=$1 AND zone_key='contour_lift'`,[company]);
      }
      if(unsafe) {
        // Отказ в выдаче цены не отменяет самостоятельное приветствие.
        assert.deepEqual(texts(),greet?[hello]:[]);
        assert.deepEqual(events,greet?['Graph']:[]);
        assert.equal((await db.query('SELECT * FROM ai.scenario_deliveries WHERE template_id=$1',[template])).rowCount,0);
        return;
      }
      assert.deepEqual(texts(),change?[]:[expected]);
      assert.deepEqual(events,change?[1,'authorize:409']:['authorize:200','Graph','ack:200']);
      assert.deepEqual((await db.query(`SELECT city,payloads,consumed,provider_ids,delivered_at IS NOT NULL AS delivered
        FROM ai.scenario_deliveries WHERE template_id=$1`,[template])).rows,[{city:'moscow',payloads:[{type:'text',text:expected}],
        consumed:change?0:1,provider_ids:change?null:['provider-1'],delivered:!change}]);
      assert.deepEqual((await db.query('SELECT ig_id,body FROM instagram.messages WHERE from_me')).rows,change?[]:[{ig_id:'provider-1',body:expected}]);
      assert.equal((await db.query('SELECT * FROM ai.scenario_flows')).rowCount,change?0:1);
    });
  }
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
  await t.test('Старое обращение или исходящее исключает приветствие навсегда',async()=>{
    for(const days of [1,7,8,400]) for(const from_me of [false,true]) {
      await reset();
      await db.query('UPDATE ai.welcome_settings SET idle_days=1');
      await store.saveMessages('123',[{mid:'prev',from_me,body:'старое',stamp:new Date(Date.now()-days*86400000).toISOString()}]);
      await handleMessages([msg('new')]);await drain();assert.deepEqual(texts(),[]);
    }
  });
  await t.test('Даже после удаления сообщений старое приветствие не повторяется',async()=>{
    await reset();
    await db.query(`INSERT INTO instagram.welcome_claims(company_id,thread_id,inbound_at,claimed_at)
      VALUES ($1,'123',now()-interval '400 days',now()-interval '400 days')`,[company]);
    await handleMessages([msg('again')]);await drain();assert.deepEqual(texts(),[]);
  });
  await t.test('Повторное обращение не запускает приветствие через год',async()=>{
    await reset();await handleMessages([msg('first')]);await drain();
    assert.deepEqual(texts(),[hello]);
    await db.query(`UPDATE instagram.messages SET sent_at=sent_at-interval '1 year',created_at=created_at-interval '1 year'`);
    await db.query(`UPDATE instagram.welcome_claims SET inbound_at=inbound_at-interval '1 year',claimed_at=claimed_at-interval '1 year'`);
    await handleMessages([msg('return')]);await drain();assert.deepEqual(texts(),[hello]);
  });
  await t.test('Выключение приветствия и отзыв одобрения',async()=>{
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
  for(const tie of [false,true]) await t.test(`разные воркеры: один старт сессии, равные даты: ${tie}`,async()=>{
    await reset();
    const {prepareWelcome}=await import('../src/welcome.js');
    const start=Date.now()-2000;
    const batches=await Promise.all(['first','second'].map((mid,i)=>store.saveMessages('123',[
      {mid,body:'Вопрос',stamp:new Date(start+(tie?0:i*1000)).toISOString()},
    ])));
    if(tie) await db.query('UPDATE instagram.messages SET created_at=sent_at');
    mids=[tie&&batches[1].inbound<batches[0].inbound?'second':'first'];
    const tokens=await Promise.all(batches.map(b=>prepareWelcome('123',[b])));
    assert.equal(tokens.filter(Boolean).length,1);
    if(!tie) assert.ok(tokens[0]);
    const winner=tokens.find(Boolean);
    assert.ok((await sendMessage('123',hello,{welcome:winner})).ok);
    assert.deepEqual(texts(),[hello]);
    assert.equal((await db.query('SELECT * FROM instagram.welcome_claims')).rowCount,1);
    for(const b of batches) assert.equal(await prepareWelcome('123',[b]),null);
  });
  await t.test('FAQ в пачке и более позднее исходящее отдельно блокируют старт',async()=>{
    const {prepareWelcome}=await import('../src/welcome.js');
    for(const outgoing of [false,true]) {
      await reset();
      const first=await store.saveMessages('123',[{mid:'a',body:'Вопрос',stamp:new Date(Date.now()-2000).toISOString()}]);
      const next=await store.saveMessages('123',[{mid:'b',from_me:outgoing,body:outgoing?'Ответ':'Лазерная липосакция ‼️НОГ‼️',stamp:new Date().toISOString()}]);
      assert.equal(await prepareWelcome('123',outgoing?[first]:[first,next]),null);
    }
  });
  await t.test('конкурентный захват и подмена на реальном Graph sink',async()=>{
    const {prepareWelcome}=await import('../src/welcome.js');
    await reset();mids=['a'];const batch=[await store.saveMessages('123',[{mid:'a',body:'Вопрос',stamp:new Date().toISOString()}])];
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
      if(historyRead && sql.includes('integration_credentials'))await db.query("UPDATE ai.reply_templates SET body='Другой текст'");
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
        if(historyRead && statement.includes('integration_credentials'))await db.query(sql);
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
