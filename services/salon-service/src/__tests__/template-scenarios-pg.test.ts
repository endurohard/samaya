import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import type { Server } from 'node:http';
import { SignJWT } from 'jose';
const enabled = !!process.env.CONTOUR_TEST_DATABASE_URL;
vi.hoisted(() => { process.env.TYPESAFE_API_KEY = 'fixture-local-only'; process.env.MEDIA_DIR=(process.env.TMPDIR||process.cwd())+'/samaya-scenario-api-media-'+process.pid; process.env.JWT_SECRET='scenario-local-fixture-secret-no-production'; process.env.INTERNAL_TOKEN='scenario-local-service-token'; process.env.DEFAULT_COMPANY_ID='10000000-0000-4000-8000-000000000081'; });
vi.mock('../db', async () => {
  const url = process.env.CONTOUR_TEST_DATABASE_URL;
  if (!url) return { pool: { query: vi.fn(), end: vi.fn() } };
  const target = new URL(url);
  if (target.protocol!=='postgresql:' || target.search || target.hash || target.hostname !== '127.0.0.1' || target.port !== '56439' || target.pathname !== '/samaya_contour_city_test') throw new Error('Только изолированная локальная БД');
  const { Pool } = await import('pg');
  return { pool: new Pool({ connectionString: url, max:1, connectionTimeoutMillis:1000 }) };
});
vi.mock('../ai/telegram', () => ({ notifyNeedsReply: vi.fn(async () => ({ ok: false })), sendTelegram: vi.fn(), telegramTarget: vi.fn(), tgDispatcher: vi.fn() }));
vi.mock('../ai/telegram-replies', () => ({ rememberNotification: vi.fn() }));
import { pool } from '../db';
import router from '../routes/ai';
import { errorHandler } from '../middleware';
import { notifyNeedsReply } from '../ai/telegram';
import { rememberNotification } from '../ai/telegram-replies';
import * as priceDialog from '../ai/price-dialog';
let server:Server, base:string;
const realFetch=globalThis.fetch;
async function jwt(role='owner',tenant=company,permissions?:Record<string,boolean>) {
  return new SignJWT({company_id:tenant,role,type:'access',permissions}).setProtectedHeader({alg:'HS256'}).setSubject('scenario-fixture-owner').setIssuedAt().setExpirationTime('5m').sign(new TextEncoder().encode(process.env.JWT_SECRET));
}
async function http(method:string,route:string,token?:string,body?:unknown) {
  const r=await realFetch(base+route,{method,headers:{...(token?{authorization:`Bearer ${token}`} : {}),...(body===undefined?{}:{'content-type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)})});
  return {status:r.status,body:await r.json() as any};
}
const company = '10000000-0000-4000-8000-000000000081';
const other = '10000000-0000-4000-8000-000000000082';
let template: string;
const variant = (city = 'moscow', text = 'Утверждённый текст') => ({city,matcher:'Вопрос об услуге',enabled:true,autosend:true,test_exempt:false,steps:[{type:'text',text,after:'stop'}]});
async function request(method: string, route: string, body: any = {}, scope = company, role = route==='/reply'||route.startsWith('/scenario-')?'service':'owner') {
  const entry = (router as any).stack.find((s: any) => s.route?.path === route && s.route.methods[method]);
  expect(entry, `Маршрут ${method} ${route} существует`).toBeTruthy();
  let status = 200, result: any;
  const res: any = {status: (s: number) => {status = s; return res;}, json: (b: any) => {result = b; return res;}};
  let error: any;
  await entry.route.stack.at(-1).handle({params:{id:template},body,auth:{company_id:scope,role}},res,(e: any) => {error=e;});
  if (error) return {status:error.status ?? error.statusCode ?? (error.name==='ZodError'?400:500),body:{code:error.code,message:error.message}};
  return {status,body:result};
}
async function deliver(d:any, prefix='scenario-proof', overHttp=false) {
  const send=(route:string,body:unknown)=>overHttp ? http('POST',route,process.env.INTERNAL_TOKEN,body) : request('post',route,body);
  const ids:string[]=[];
  for(let i=0;i<d.reply_parts.length;i++) {
    const part=d.reply_parts[i];const payload=(await pool.query('SELECT payloads FROM ai.scenario_deliveries WHERE permit=$1',[d.scenario_delivery.permit])).rows[0].payloads[i];
    expect((await send('/scenario-authorize',{permit:d.scenario_delivery.permit,company_id:company,channel:'instagram',thread_id:'scenario-fixture',recipient_id:'scenario-fixture',part_index:i,payload,consume:true})).status).toBe(200);
    const id=`${prefix}-${i}`;ids.push(id);
    await pool.query(`INSERT INTO instagram.messages(ig_id,company_id,thread_id,from_me,body,msg_type,media_name,author_name,sent_at) VALUES($1,$2,'scenario-fixture',true,$3,$4,$5,'Ассистент',clock_timestamp())`,[id,company,part.type==='text'?part.text:'',part.type==='text'?'text':'media',part.asset??null]);
  }
  return send('/scenario-delivered',{permit:d.scenario_delivery.permit,channel:'instagram',thread_id:'scenario-fixture',parts:d.reply_parts,provider_ids:ids});
}
async function clean() {
  await pool.query(`DELETE FROM ai.reply_templates WHERE company_id=ANY($1::uuid[])`,[[company,other]]);
  for (const table of ['ai.dialog_scenario','ai.reply_log','ai.channel_settings','ai.price_dialog','ai.price_zones','instagram.messages','instagram.threads']) await pool.query(`DELETE FROM ${table} WHERE company_id=ANY($1::uuid[])`,[[company,other]]);
}
describe.skipIf(!enabled)('Городские сценарии: реальные PostgreSQL routes', () => {
  beforeAll(async()=>{
    const db=(await pool.query('SELECT current_database() AS name,inet_server_port() AS port,host(inet_server_addr()) AS host')).rows[0];
    expect(db).toEqual({name:'samaya_contour_city_test',port:56439,host:'127.0.0.1'});
    const app=express();app.use(express.json());app.use('/ai',router);app.use(errorHandler);
    server=app.listen(0,'127.0.0.1');await new Promise<void>(resolve=>server.once('listening',resolve));
    base=`http://127.0.0.1:${(server.address() as any).port}/ai`;
  });
  beforeEach(async () => {
    await clean();
    template = (await pool.query(`INSERT INTO ai.reply_templates(company_id,topic,title,matcher,body,enabled,autosend)
      VALUES ($1,'scenario_fixture','Проверка','Услуга','Legacy',true,true) RETURNING id`,[company])).rows[0].id;
  });
  afterAll(async () => { if(server) await new Promise<void>(resolve=>server.close(()=>resolve())); await clean(); await pool.end(); });
  it('pool.max=1: насыщенные authorize сохраняют human/whitelist guards без второго checkout и timeout', async () => {
    await pool.query(`INSERT INTO instagram.threads(thread_id,company_id,username) VALUES('scenario-fixture',$1,'tester')`,[company]);
    await pool.query(`INSERT INTO ai.channel_settings(company_id,channel,test_mode,test_users) VALUES($1,'instagram',true,ARRAY['tester'])`,[company]);
    await pool.query(`INSERT INTO instagram.messages(ig_id,company_id,thread_id,from_me,body,sent_at) VALUES('prior-human',$1,'scenario-fixture',true,'Ответ сотрудника',clock_timestamp())`,[company]);
    await request('put','/templates/:id/scenario',{expected_version:0,variants:[variant()]});
    vi.stubGlobal('fetch',vi.fn(async()=>({ok:true,json:async()=>({answers:{theme:{choice:'scenario_fixture',confidence:0.99}}})})));
    try {
      const d=(await request('post','/reply',{text:'Услуга Москва',channel:'instagram',thread_id:'scenario-fixture'})).body;
      expect(d.action).toBe('sent');expect((pool as any).options.max).toBe(1);
      const payload={permit:d.scenario_delivery.permit,company_id:company,channel:'instagram',thread_id:'scenario-fixture',recipient_id:'scenario-fixture',part_index:0,payload:d.reply_parts[0],consume:false};
      const results=await Promise.all(Array.from({length:4},()=>request('post','/scenario-authorize',payload)));
      expect(results.map(x=>x.status)).toEqual([200,200,200,200]);
      expect((pool as any).totalCount).toBe(1);expect((pool as any).waitingCount).toBe(0);
      const consumed=await Promise.all(Array.from({length:4},()=>request('post','/scenario-authorize',{...payload,consume:true})));
      expect(consumed.map(x=>x.status).sort()).toEqual([200,409,409,409]);
      await pool.query(`UPDATE ai.channel_settings SET test_users='{}' WHERE company_id=$1`,[company]);
      expect((await request('post','/scenario-delivered',{permit:payload.permit,thread_id:'scenario-fixture',channel:'instagram',parts:d.reply_parts,provider_ids:['not-persisted']})).status).toBe(409);
      expect((await pool.query('SELECT * FROM ai.scenario_flows WHERE company_id=$1',[company])).rows).toHaveLength(0);
    } finally {vi.unstubAllGlobals();}
  });
  it.each(['existing','absent'])('HTTP version fence: %s flow меняется между decision и authorize без consume/state writes', async mode => {
    await pool.query(`INSERT INTO instagram.threads(thread_id,company_id,username) VALUES('scenario-fixture',$1,'tester')`,[company]);
    await pool.query(`INSERT INTO ai.channel_settings(company_id,channel,test_mode,test_users) VALUES($1,'instagram',true,ARRAY['tester'])`,[company]);
    await request('put','/templates/:id/scenario',{expected_version:0,variants:[variant()]});
    vi.stubGlobal('fetch',vi.fn(async()=>({ok:true,json:async()=>({answers:{theme:{choice:'scenario_fixture',confidence:0.99}}})})));
    try {
      if(mode==='existing') {
        const initial=(await http('POST','/reply',process.env.INTERNAL_TOKEN,{text:'Услуга Москва начало',channel:'instagram',thread_id:'scenario-fixture'})).body;
        expect((await deliver(initial,'fence-initial')).status).toBe(200);
      }
      const d=(await http('POST','/reply',process.env.INTERNAL_TOKEN,{text:'Услуга Москва новая',channel:'instagram',thread_id:'scenario-fixture'})).body;
      const auth={permit:d.scenario_delivery.permit,company_id:company,channel:'instagram',thread_id:'scenario-fixture',recipient_id:'scenario-fixture',part_index:0,payload:d.reply_parts[0],consume:false};
      expect((await http('POST','/scenario-authorize',process.env.INTERNAL_TOKEN,auth)).status).toBe(200);
      const p=(await pool.query('SELECT * FROM ai.scenario_deliveries WHERE permit=$1',[auth.permit])).rows[0];
      expect(String(p.flow_version)).toBe(mode==='existing'?'1':'0');
      if(mode==='existing') await pool.query('UPDATE ai.scenario_flows SET version=version+1 WHERE company_id=$1',[company]);
      else await pool.query(`INSERT INTO ai.scenario_flows(company_id,channel,thread_id,version,template_id,settings_version,owner_version,state,delivered_permit,expires_at) VALUES($1,'instagram','scenario-fixture',1,$2,1,$3,'{}',$4,clock_timestamp()+interval '30 minutes')`,[company,template,p.owner_version,p.permit]);
      const before=(await pool.query('SELECT * FROM ai.scenario_flows WHERE company_id=$1',[company])).rows;
      const owner=(await pool.query('SELECT * FROM ai.dialog_scenario WHERE company_id=$1',[company])).rows;
      for(const consume of [false,true]) expect((await http('POST','/scenario-authorize',process.env.INTERNAL_TOKEN,{...auth,consume})).status).toBe(409);
      expect((await pool.query('SELECT * FROM ai.scenario_deliveries WHERE permit=$1',[auth.permit])).rows[0]).toEqual(p);
      expect((await pool.query('SELECT * FROM ai.scenario_flows WHERE company_id=$1',[company])).rows).toEqual(before);
      expect((await pool.query('SELECT * FROM ai.dialog_scenario WHERE company_id=$1',[company])).rows).toEqual(owner);
    } finally {vi.unstubAllGlobals();}
  });
  it('HTTP + настоящий JWT: auth/RBAC/tenant/CAS и asset-only Save/Cancel boundary', async () => {
    const path=`/templates/${template}/scenario`;
    expect((await http('GET',path)).status).toBe(401);
    expect((await http('GET',path,await jwt('staff',company,{'ai.view':true}))).status).toBe(200);
    expect((await http('PUT',path,await jwt('staff',company,{'ai.view':true}),{expected_version:0,variants:[variant()]})).status).toBe(403);
    expect((await http('GET',path,await jwt('owner',other))).status).toBe(404);
    const owner=await jwt();
    const upload=await realFetch(base+path+'/image',{method:'POST',headers:{authorization:`Bearer ${owner}`,'content-type':'image/png'},body:Buffer.from('local-http-image')});
    expect(upload.status).toBe(200);const asset=(await upload.json() as any).asset;
    expect((await http('GET',path,owner)).body).toMatchObject({version:0,variants:[]});
    expect((await pool.query('SELECT body FROM ai.reply_templates WHERE id=$1',[template])).rows[0].body).toBe('Legacy');
    const body={expected_version:0,variants:[{...variant(),steps:[{type:'photo',asset,after:'stop'}]}]};
    expect((await http('PUT',path,owner,body)).status).toBe(200);
    expect(await http('PUT',path,owner,body)).toMatchObject({status:409,body:{code:'SCENARIO_CHANGED'}});
    expect((await http('POST','/scenario-authorize',owner,{})).status).toBe(403);
    expect((await http('POST','/reply',owner,{text:'Услуга Москва',thread_id:'scenario-fixture',scenario_only:true})).status).toBe(403);
  });
  it('HTTP service: /reply → consume → persisted provider id → ACK действительно продвигает flow один раз', async () => {
    await pool.query(`INSERT INTO instagram.threads(thread_id,company_id,username) VALUES('scenario-fixture',$1,'tester')`,[company]);
    await pool.query(`INSERT INTO ai.channel_settings(company_id,channel,test_mode,test_users) VALUES($1,'instagram',true,ARRAY['tester'])`,[company]);
    await http('PUT',`/templates/${template}/scenario`,await jwt(),{expected_version:0,variants:[variant()]});
    vi.stubGlobal('fetch',vi.fn(async()=>({ok:true,json:async()=>({answers:{theme:{choice:'scenario_fixture',confidence:0.99}}})})));
    try {
      const token=process.env.INTERNAL_TOKEN;
      const first=await http('POST','/reply',token,{text:'Услуга Москва',channel:'instagram',thread_id:'scenario-fixture'});
      expect(first).toMatchObject({status:200,body:{action:'sent',scenario_delivery:{permit:expect.any(String)}}});
      const d=first.body;
      const authorization={permit:d.scenario_delivery.permit,company_id:company,channel:'instagram',thread_id:'scenario-fixture',recipient_id:'scenario-fixture',part_index:0,payload:d.reply_parts[0],consume:true};
      expect((await http('POST','/scenario-authorize',token,authorization)).status).toBe(200);
      expect((await pool.query('SELECT * FROM ai.scenario_flows WHERE company_id=$1',[company])).rows).toHaveLength(0);
      await pool.query(`INSERT INTO instagram.messages(ig_id,company_id,thread_id,from_me,body,author_name,sent_at) VALUES('http-provider-id',$1,'scenario-fixture',true,$2,'Ассистент',clock_timestamp())`,[company,d.reply_parts[0].text]);
      const ack={permit:authorization.permit,thread_id:'scenario-fixture',channel:'instagram',parts:d.reply_parts,provider_ids:['http-provider-id']};
      expect((await http('POST','/scenario-delivered',token,ack)).status).toBe(200);
      expect((await http('POST','/scenario-delivered',token,ack)).status).toBe(200);
      expect((await pool.query('SELECT version::text FROM ai.scenario_flows WHERE company_id=$1',[company])).rows).toEqual([{version:'1'}]);
    } finally {vi.unstubAllGlobals();}
  });
  it('asset-only upload не меняет legacy/версию, ownership не переносится между tenant', async () => {
    const entry=(router as any).stack.find((s:any)=>s.route?.path==='/templates/:id/scenario/image');
    expect(entry,'Asset-only маршрут существует').toBeTruthy();
    let uploaded:any, error:any;
    await entry.route.stack.at(-1).handle({params:{id:template},auth:{company_id:company},headers:{'content-type':'image/png'},body:Buffer.from('fixture-image')},
      {json:(x:any)=>{uploaded=x;}},(e:any)=>{error=e;});
    expect(error).toBeUndefined();
    expect(uploaded.asset).toMatch(/^tpl-/);
    expect((await pool.query('SELECT body FROM ai.reply_templates WHERE id=$1',[template])).rows[0].body).toBe('Legacy');
    expect((await request('get','/templates/:id/scenario')).body.version).toBe(0);
    const photo={...variant(),steps:[{type:'photo',asset:uploaded.asset,after:'stop'}]};
    expect((await request('put','/templates/:id/scenario',{expected_version:0,variants:[photo]})).status).toBe(200);
    const otherTemplate=(await pool.query(`INSERT INTO ai.reply_templates(company_id,topic,title,matcher,body) VALUES($1,'other','Другой','Другой','') RETURNING id`,[other])).rows[0].id;
    const original=template;template=otherTemplate;
    await pool.query(`UPDATE ai.reply_templates SET body=$2 WHERE id=$1`,[otherTemplate,`--- фото: ${uploaded.asset}`]);
    expect((await request('put','/templates/:id/scenario',{expected_version:0,variants:[photo]},other)).status).toBe(400);
    template=original;
    expect((await request('put','/templates/:id/scenario',{expected_version:1,variants:[{...photo,steps:[{type:'photo',asset:'../etc/passwd',after:'stop'}]}]})).status).toBe(400);
  });
  it('исполняет только точный город, части в порядке; HTTP decision не двигает flow', async () => {
    await pool.query(`INSERT INTO instagram.threads(thread_id,company_id) VALUES('scenario-fixture',$1) ON CONFLICT DO NOTHING`,[company]);
    const variants=[{...variant('moscow'),steps:[{type:'text',text:'Москва первая',after:'auto'},{type:'question',text:'Какая зона?',expected:'zone',after:'reply'}]},variant('kaspiysk','Каспийск отдельно')];
    await request('put','/templates/:id/scenario',{expected_version:0,variants});
    const jev=vi.fn(async()=>({ok:true,json:async()=>({answers:{theme:{choice:'scenario_fixture',confidence:0.99}}})}));
    vi.stubGlobal('fetch',jev);
    try {
      const first=await request('post','/reply',{text:'Услуга в Москве',channel:'instagram',thread_id:'scenario-fixture'});
      expect(first).toMatchObject({status:200,body:{topic:'scenario_fixture',action:'sent',confidence:0.99,reply_in_parts:true,reply_parts:[{type:'text',text:'Москва первая'},{type:'text',text:'Какая зона?'}],scenario_delivery:{permit:expect.any(String)}}});
      expect(JSON.parse((jev.mock.calls[0] as any)[1].body).questions.theme.criteria.scenario_fixture).toContain(variants[0].matcher);
      expect((await pool.query('SELECT * FROM ai.scenario_flows WHERE company_id=$1',[company])).rows).toHaveLength(0);
      const second=await request('post','/reply',{text:'Москва',channel:'instagram',thread_id:'scenario-fixture'});
      expect(second.body).toMatchObject({action:'draft',reply:null});
      expect(second.body.scenario_delivery).toBeUndefined();
    } finally {vi.unstubAllGlobals();}
  });
  it('только все принятые и сохранённые части открывают city continuation через Jev', async () => {
    await pool.query(`INSERT INTO instagram.threads(thread_id,company_id,username) VALUES('scenario-fixture',$1,'tester')`,[company]);
    await pool.query(`INSERT INTO ai.channel_settings(company_id,channel,test_mode,test_users) VALUES($1,'instagram',true,ARRAY['tester'])`,[company]);
    const variants=[{...variant('unknown'),steps:[{type:'text',text:'Пояснение',after:'auto'},{type:'question',text:'Утверждённый вопрос города?',expected:'city',after:'city'}]},variant('moscow','Только Москва')];
    await request('put','/templates/:id/scenario',{expected_version:0,variants});
    const jev=vi.fn(async()=>({ok:true,json:async()=>({answers:{theme:{choice:'scenario_fixture',confidence:0.99}}})}));vi.stubGlobal('fetch',jev);
    try {
      const first=(await request('post','/reply',{text:'Расскажите об услуге',channel:'instagram',thread_id:'scenario-fixture'})).body;
      expect(first.reply_parts).toHaveLength(2);
      const permit=first.scenario_delivery.permit;
      const callback={permit,thread_id:'scenario-fixture',channel:'instagram',parts:first.reply_parts,provider_ids:['scenario-msg-0','scenario-msg-1']};
      expect((await request('post','/scenario-delivered',callback)).status).toBe(409);
      for (let i=0;i<2;i++) {
        const auth={permit,company_id:company,channel:'instagram',thread_id:'scenario-fixture',recipient_id:'scenario-fixture',part_index:i,payload:first.reply_parts[i],consume:true};
        expect(await request('post','/scenario-authorize',auth)).toMatchObject({status:200,body:{ok:true}});
        expect((await request('post','/scenario-authorize',auth)).status).toBe(409);
        await pool.query(`INSERT INTO instagram.messages(ig_id,company_id,thread_id,from_me,body,author_name,sent_at) VALUES($1,$2,'scenario-fixture',true,$3,'Ассистент',clock_timestamp())`,[callback.provider_ids[i],company,first.reply_parts[i].text]);
        if(i===0) expect((await request('post','/scenario-delivered',callback)).status).toBe(409);
      }
      expect(await request('post','/scenario-delivered',callback)).toMatchObject({status:200,body:{ok:true}});
      expect(await request('post','/scenario-delivered',callback)).toMatchObject({status:200,body:{ok:true}});
      expect((await pool.query('SELECT version::text FROM ai.scenario_flows WHERE company_id=$1',[company])).rows).toEqual([{version:'1'}]);
      const second=(await request('post','/reply',{text:'Москва',channel:'instagram',thread_id:'scenario-fixture'})).body;
      expect(second).toMatchObject({action:'sent',confidence:0.99,reply_parts:[{type:'text',text:'Только Москва'}]});
      expect(JSON.parse((jev.mock.calls.at(-1) as any)[1].body).state).toContain('Утверждённый вопрос города?');
      expect((await pool.query('SELECT version::text FROM ai.scenario_flows WHERE company_id=$1',[company])).rows).toEqual([{version:'1'}]);
    } finally {vi.unstubAllGlobals();}
  });
  it('исполняет photo как media part и привязывает permit к SHA256 фактического файла', async () => {
    await pool.query(`INSERT INTO instagram.threads(thread_id,company_id,username) VALUES('scenario-fixture',$1,'tester')`,[company]);
    await pool.query(`INSERT INTO ai.channel_settings(company_id,channel,test_mode,test_users) VALUES($1,'instagram',false,'{}')`,[company]);
    const entry=(router as any).stack.find((s:any)=>s.route?.path==='/templates/:id/scenario/image');
    let uploaded:any;
    await entry.route.stack.at(-1).handle({params:{id:template},auth:{company_id:company},headers:{'content-type':'image/png'},body:Buffer.from('real-local-image-bytes')},{json:(x:any)=>{uploaded=x;}},(e:any)=>{if(e)throw e;});
    await request('put','/templates/:id/scenario',{expected_version:0,variants:[{...variant('moscow'),steps:[{type:'text',text:'До фото',after:'auto'},{type:'photo',asset:uploaded.asset,after:'auto'},{type:'text',text:'После фото',after:'stop'}]}]});
    vi.stubGlobal('fetch',vi.fn(async()=>({ok:true,json:async()=>({answers:{theme:{choice:'scenario_fixture',confidence:0.99}}})})));
    try {
      const d=(await request('post','/reply',{text:'Услуга Москва',channel:'instagram',thread_id:'scenario-fixture'})).body;
      expect(d).toMatchObject({action:'sent',reply_parts:[{type:'text',text:'До фото'},{type:'image',asset:uploaded.asset},{type:'text',text:'После фото'}]});
      const stored=(await pool.query('SELECT payloads FROM ai.scenario_deliveries WHERE permit=$1',[d.scenario_delivery.permit])).rows[0];
      const {createHash}=await import('node:crypto');
      expect(stored.payloads[1]).toEqual({type:'photo',asset:uploaded.asset,sha256:createHash('sha256').update('real-local-image-bytes').digest('hex')});
      expect((await deliver(d,'photo-proof')).status).toBe(200);
      expect((await pool.query('SELECT version::text FROM ai.scenario_flows WHERE company_id=$1',[company])).rows).toEqual([{version:'1'}]);
    } finally {vi.unstubAllGlobals();}
  });
  it('price исполняет актуальную enabled DB-цену; неизвестный город задаёт только утверждённый вопрос', async () => {
    await pool.query(`INSERT INTO instagram.threads(thread_id,company_id) VALUES('scenario-fixture',$1)`,[company]);
    await pool.query(`INSERT INTO ai.price_zones(company_id,zone_key,title,by_weight,price_kaspiysk,price_moscow,enabled) VALUES($1,'contour_lift','Fixture',false,123000,234000,true)`,[company]);
    const price={type:'price',zone_key:'contour_lift',text:'Стоимость {price}',after:'stop'};
    await request('put','/templates/:id/scenario',{expected_version:0,variants:[{...variant('unknown'),steps:[price,{type:'question',text:'Выберите город для цены?',expected:'city',after:'city'}]},{...variant('moscow'),steps:[price]}]});
    vi.stubGlobal('fetch',vi.fn(async()=>({ok:true,json:async()=>({answers:{theme:{choice:'scenario_fixture',confidence:0.99}}})})));
    try {
      const unknown=(await request('post','/reply',{text:'Сколько стоит услуга',channel:'instagram',thread_id:'scenario-fixture'})).body;
      expect(unknown).toMatchObject({action:'sent',reply_parts:[{type:'text',text:'Выберите город для цены?'}]});
      const moscow=(await request('post','/reply',{text:'Сколько стоит услуга в Москве',channel:'instagram',thread_id:'scenario-fixture'})).body;
      expect(moscow).toMatchObject({action:'sent',reply_parts:[{type:'text',text:'Стоимость 234 000 ₽'}]});
      await pool.query(`UPDATE ai.price_zones SET price_moscow=345000 WHERE company_id=$1`,[company]);
      expect((await request('post','/reply',{text:'Стоимость услуги Москва',channel:'instagram',thread_id:'scenario-fixture'})).body.reply).toBe('Стоимость 345 000 ₽');
      await pool.query('UPDATE ai.price_zones SET enabled=false WHERE company_id=$1',[company]);
      expect((await request('post','/reply',{text:'Стоимость услуги Москва',channel:'instagram',thread_id:'scenario-fixture'})).body).toMatchObject({action:'draft',reply:null});
    } finally {vi.unstubAllGlobals();}
  });
  it('handoff исполняет передачу администратору без клиентского permit и без выдачи prefix за доставку', async () => {
    vi.mocked(notifyNeedsReply).mockResolvedValueOnce({ok:true,messageId:12345,chatId:'fixture-chat'});
    vi.mocked(rememberNotification).mockClear();
    await pool.query(`INSERT INTO instagram.threads(thread_id,company_id) VALUES('scenario-fixture',$1)`,[company]);
    await request('put','/templates/:id/scenario',{expected_version:0,variants:[{...variant('moscow'),steps:[{type:'text',text:'Неотправленный prefix',after:'auto'},{type:'handoff',text:'Утверждённая подсказка сотруднику',after:'stop'}]}]});
    vi.stubGlobal('fetch',vi.fn(async()=>({ok:true,json:async()=>({answers:{theme:{choice:'scenario_fixture',confidence:0.99}}})})));
    try {
      const d=(await request('post','/reply',{text:'Услуга Москва',channel:'instagram',thread_id:'scenario-fixture'})).body;
      expect(d).toMatchObject({action:'draft',reply:'Утверждённая подсказка сотруднику',reply_parts:[],reason:'сценарий передан администратору'});
      await vi.waitFor(()=>expect(rememberNotification).toHaveBeenCalledWith({chatId:'fixture-chat',messageId:12345,channel:'instagram',threadKey:'scenario-fixture',who:'scenario-fixture'}));
      expect(d.scenario_delivery).toBeUndefined();
      expect((await pool.query('SELECT * FROM ai.scenario_flows WHERE company_id=$1',[company])).rows).toHaveLength(0);
    } finally {vi.unstubAllGlobals();}
  });
  it('authorize перечитывает текущий прайс и не допускает старую сумму после правки', async () => {
    await pool.query(`INSERT INTO instagram.threads(thread_id,company_id) VALUES('scenario-fixture',$1)`,[company]);
    await pool.query(`INSERT INTO ai.channel_settings(company_id,channel,test_mode,test_users) VALUES($1,'instagram',false,'{}')`,[company]);
    await pool.query(`INSERT INTO ai.price_zones(company_id,zone_key,title,by_weight,price_kaspiysk,price_moscow,enabled) VALUES($1,'contour_lift','Fixture',false,123000,234000,true)`,[company]);
    await request('put','/templates/:id/scenario',{expected_version:0,variants:[{...variant('moscow'),steps:[{type:'price',zone_key:'contour_lift',after:'stop'}]}]});
    vi.stubGlobal('fetch',vi.fn(async()=>({ok:true,json:async()=>({answers:{theme:{choice:'scenario_fixture',confidence:0.99}}})})));
    try {
      const d=(await request('post','/reply',{text:'Услуга Москва',channel:'instagram',thread_id:'scenario-fixture'})).body;
      const auth={permit:d.scenario_delivery.permit,company_id:company,channel:'instagram',thread_id:'scenario-fixture',recipient_id:'scenario-fixture',part_index:0,payload:d.reply_parts[0],consume:false};
      expect((await request('post','/scenario-authorize',auth)).status).toBe(200);
      await pool.query('UPDATE ai.price_zones SET price_moscow=345000 WHERE company_id=$1',[company]);
      expect((await request('post','/scenario-authorize',auth)).status).toBe(409);
      expect((await pool.query('SELECT consumed FROM ai.scenario_deliveries WHERE permit=$1',[auth.permit])).rows[0].consumed).toBe(0);
    } finally {vi.unstubAllGlobals();}
  });
  it('исключение нового/изменённого варианта false; повторное подтверждение и другой город независимы', async () => {
    const variants=[{...variant('moscow'),test_exempt:true},{...variant('kaspiysk'),test_exempt:true}];
    const first=(await request('put','/templates/:id/scenario',{expected_version:0,variants})).body;
    expect(first.variants.map((v:any)=>v.test_exempt)).toEqual([false,false]);
    const approved=(await request('put','/templates/:id/scenario',{expected_version:1,variants})).body;
    expect(approved.variants.map((v:any)=>v.test_exempt)).toEqual([true,true]);
    const edited=[{...approved.variants[0],steps:[{type:'text',text:'Новый московский текст',after:'stop'}]},approved.variants[1]];
    const saved=(await request('put','/templates/:id/scenario',{expected_version:2,variants:edited})).body;
    expect(saved.variants.map((v:any)=>v.test_exempt)).toEqual([false,true]);
    expect((await request('put','/templates/:id/scenario',{expected_version:3,variants:[]})).body).toMatchObject({version:4,variants:[]});
    expect((await request('get','/templates/:id/scenario')).body.version).toBe(4);
  });
  it('только owner повторно разрешает новое исключение обкатки', async () => {
    await request('put','/templates/:id/scenario',{expected_version:0,variants:[variant()]});
    const approval={expected_version:1,variants:[{...variant(),test_exempt:true}]};
    expect((await request('put','/templates/:id/scenario',approval,company,'admin')).status).toBe(403);
    expect((await request('get','/templates/:id/scenario')).body.version).toBe(1);
    expect((await request('put','/templates/:id/scenario',approval)).body.variants[0].test_exempt).toBe(true);
  });
  it.each(['parent_enabled','parent_autosend','variant_enabled','variant_autosend','variant_exemption','owner','human','expiry','payload','recipient','foreign_tenant','malformed_policy'])(
    'sink fresh guard: %s не расходует permit', async fault => {
      await pool.query(`INSERT INTO instagram.threads(thread_id,company_id,username) VALUES('scenario-fixture',$1,'outside')`,[company]);
      await pool.query(`INSERT INTO ai.channel_settings(company_id,channel,test_mode,test_users) VALUES($1,'instagram',true,'{}')`,[company]);
      const variants=[{...variant('moscow'),test_exempt:true}];
      await request('put','/templates/:id/scenario',{expected_version:0,variants});
      await request('put','/templates/:id/scenario',{expected_version:1,variants});
      vi.stubGlobal('fetch',vi.fn(async()=>({ok:true,json:async()=>({answers:{theme:{choice:'scenario_fixture',confidence:0.99}}})})));
      try {
        const d=(await request('post','/reply',{text:'Услуга Москва',channel:'instagram',thread_id:'scenario-fixture',scenario_only:true})).body;
        expect(d.action).toBe('sent');
        const auth:any={permit:d.scenario_delivery.permit,company_id:company,channel:'instagram',thread_id:'scenario-fixture',recipient_id:'scenario-fixture',part_index:0,payload:d.reply_parts[0],consume:true};
        if(fault==='parent_enabled') await pool.query('UPDATE ai.reply_templates SET enabled=false WHERE id=$1',[template]);
        if(fault==='parent_autosend') await pool.query('UPDATE ai.reply_templates SET autosend=false WHERE id=$1',[template]);
        if(fault.startsWith('variant_')) {
          const v={...variants[0],test_exempt:fault!=='variant_exemption',enabled:fault!=='variant_enabled',autosend:fault!=='variant_autosend'};
          await request('put','/templates/:id/scenario',{expected_version:2,variants:[v]});
        }
        if(fault==='owner') await pool.query('UPDATE ai.dialog_scenario SET version=version+1 WHERE company_id=$1',[company]);
        if(fault==='human') await pool.query(`INSERT INTO instagram.messages(ig_id,company_id,thread_id,from_me,body,sent_at) VALUES('new-human',$1,'scenario-fixture',true,'Ручной ответ',clock_timestamp())`,[company]);
        if(fault==='expiry') await pool.query(`UPDATE ai.scenario_deliveries SET expires_at=clock_timestamp()-interval '1 second' WHERE permit=$1`,[auth.permit]);
        if(fault==='payload') auth.payload={type:'text',text:'Подмена'};
        if(fault==='recipient') auth.recipient_id='other-recipient';
        if(fault==='foreign_tenant') auth.company_id=other;
        if(fault==='malformed_policy') await pool.query(`UPDATE ai.channel_settings SET test_users=ARRAY['@@malformed'] WHERE company_id=$1`,[company]);
        expect((await request('post','/scenario-authorize',auth)).status).toBe(409);
        expect((await pool.query('SELECT consumed FROM ai.scenario_deliveries WHERE permit=$1',[auth.permit])).rows[0].consumed).toBe(0);
      } finally {vi.unstubAllGlobals();}
    });
  it('новый draft без городского варианта прекращает старый доставленный city-вопрос', async () => {
    await pool.query(`INSERT INTO instagram.threads(thread_id,company_id) VALUES('scenario-fixture',$1)`,[company]);
    await pool.query(`INSERT INTO ai.channel_settings(company_id,channel,test_mode,test_users) VALUES($1,'instagram',false,'{}')`,[company]);
    await request('put','/templates/:id/scenario',{expected_version:0,variants:[{...variant('unknown'),steps:[{type:'question',text:'Город?',expected:'city',after:'city'}]},variant('kaspiysk','Каспийск ответ')]});
    vi.stubGlobal('fetch',vi.fn(async()=>({ok:true,json:async()=>({answers:{theme:{choice:'scenario_fixture',confidence:0.99}}})})));
    try {
      const first=(await request('post','/reply',{text:'Расскажите об услуге',channel:'instagram',thread_id:'scenario-fixture'})).body;
      expect((await deliver(first)).status).toBe(200);
      expect((await request('post','/reply',{text:'Расскажите про услугу в Москве',channel:'instagram',thread_id:'scenario-fixture'})).body).toMatchObject({action:'draft',reply:null});
      const city=(await request('post','/reply',{text:'Каспийск',channel:'instagram',thread_id:'scenario-fixture'})).body;
      expect(city).toMatchObject({action:'draft',reply:null});
    } finally {vi.unstubAllGlobals();}
  });
  it.each(['parent_disabled','parent_no_autosend','variant_disabled','variant_no_autosend','low_confidence','human','unapproved_only','missing_city','common_no_fallback'])(
    'runtime guard %s не выдаёт отправляемый permit', async mode => {
      await pool.query(`INSERT INTO instagram.threads(thread_id,company_id) VALUES('scenario-fixture',$1)`,[company]);
      if(mode==='parent_disabled') await pool.query('UPDATE ai.reply_templates SET enabled=false WHERE id=$1',[template]);
      if(mode==='parent_no_autosend') await pool.query('UPDATE ai.reply_templates SET autosend=false WHERE id=$1',[template]);
      if(mode==='human') await pool.query(`INSERT INTO instagram.messages(ig_id,company_id,thread_id,from_me,body,sent_at) VALUES('human-initial',$1,'scenario-fixture',true,'Ручной ответ',clock_timestamp())`,[company]);
      const variants=mode==='missing_city'?[variant('kaspiysk')]:mode==='common_no_fallback'?[variant('common'),variant('kaspiysk')]:[{...variant('moscow'),enabled:mode!=='variant_disabled',autosend:mode!=='variant_no_autosend'}];
      await request('put','/templates/:id/scenario',{expected_version:0,variants});
      vi.stubGlobal('fetch',vi.fn(async()=>({ok:true,json:async()=>({answers:{theme:{choice:'scenario_fixture',confidence:mode==='low_confidence'?0.7:0.99}}})})));
      try {
        const d=(await request('post','/reply',{text:'Услуга Москва',channel:'instagram',thread_id:'scenario-fixture',scenario_only:mode==='unapproved_only'})).body;
        expect(d.action).not.toBe('sent');expect(d.scenario_delivery).toBeUndefined();
        expect((await pool.query('SELECT * FROM ai.scenario_flows WHERE company_id=$1',[company])).rows).toHaveLength(0);
        if(mode==='low_confidence') expect(d.confidence).toBe(0.7);
      } finally {vi.unstubAllGlobals();}
    });
  it('доставленные zone/weight вопросы реально исполняют последовательность и DB ступень без изменения решения Jev', async () => {
    await pool.query(`INSERT INTO instagram.threads(thread_id,company_id) VALUES('scenario-fixture',$1)`,[company]);
    await pool.query(`INSERT INTO ai.channel_settings(company_id,channel,test_mode,test_users) VALUES($1,'instagram',false,'{}')`,[company]);
    await pool.query(`INSERT INTO ai.price_zones(company_id,zone_key,title,by_weight,enabled) VALUES($1,'arms','Руки',true,true)`,[company]);
    await pool.query(`INSERT INTO ai.price_steps(company_id,zone_key,max_weight,price_kaspiysk,price_moscow,sort_order) VALUES($1,'arms',70,111000,222000,1),($1,'arms',null,333000,444000,2)`,[company]);
    await request('put','/templates/:id/scenario',{expected_version:0,variants:[{...variant('moscow'),steps:[{type:'question',text:'Какая зона?',expected:'zone',after:'reply'},{type:'question',text:'Какой вес?',expected:'weight',after:'reply'},{type:'price',zone_key:'arms',after:'stop'}]}]});
    const jev=vi.fn(async()=>({ok:true,json:async()=>({answers:{theme:{choice:'scenario_fixture',confidence:0.99}}})}));vi.stubGlobal('fetch',jev);
    try {
      const first=(await request('post','/reply',{text:'Услуга Москва',channel:'instagram',thread_id:'scenario-fixture'})).body;
      expect(first.reply).toBe('Какая зона?');expect((await deliver(first,'zone-proof')).status).toBe(200);
      const second=(await request('post','/reply',{text:'руки',channel:'instagram',thread_id:'scenario-fixture'})).body;
      expect(second.reply).toBe('Какой вес?');expect(JSON.parse((jev.mock.calls.at(-1) as any)[1].body).state).toContain('"expectedField":"zone"');
      expect((await deliver(second,'weight-proof')).status).toBe(200);
      const third=(await request('post','/reply',{text:'65 кг',channel:'instagram',thread_id:'scenario-fixture'})).body;
      expect(third).toMatchObject({action:'sent',confidence:0.99,reply:'222 000 ₽'});
      expect((await deliver(third,'price-proof')).status).toBe(200);
      expect((await pool.query('SELECT version::text,state FROM ai.scenario_flows WHERE company_id=$1',[company])).rows[0]).toMatchObject({version:'3',state:{weight:65,zone:'arms',after:'stop'}});
    } finally {vi.unstubAllGlobals();}
  });
  it('полученная zone не превращается в цену другой статически настроенной зоны', async () => {
    await pool.query(`INSERT INTO instagram.threads(thread_id,company_id) VALUES('scenario-fixture',$1)`,[company]);
    await pool.query(`INSERT INTO ai.channel_settings(company_id,channel,test_mode,test_users) VALUES($1,'instagram',false,'{}')`,[company]);
    await pool.query(`INSERT INTO ai.price_zones(company_id,zone_key,title,by_weight,price_moscow,price_kaspiysk,enabled) VALUES($1,'arms','Руки',false,222000,111000,true)`,[company]);
    await request('put','/templates/:id/scenario',{expected_version:0,variants:[{...variant('moscow'),steps:[{type:'question',text:'Какая зона?',expected:'zone',after:'reply'},{type:'price',zone_key:'arms',after:'stop'}]}]});
    vi.stubGlobal('fetch',vi.fn(async()=>({ok:true,json:async()=>({answers:{theme:{choice:'scenario_fixture',confidence:0.99}}})})));
    try {
      const first=(await request('post','/reply',{text:'Услуга Москва',channel:'instagram',thread_id:'scenario-fixture'})).body;
      expect((await deliver(first)).status).toBe(200);
      expect((await request('post','/reply',{text:'живот',channel:'instagram',thread_id:'scenario-fixture'})).body).toMatchObject({action:'draft',reply:null});
    } finally {vi.unstubAllGlobals();}
  });
  it.each(['undelivered','context_error'])('два входящих после %s не воскрешают конкурирующий priced legacy flow',async mode=>{
    await pool.query(`INSERT INTO instagram.threads(thread_id,company_id) VALUES('scenario-fixture',$1)`,[company]);
    await pool.query(`INSERT INTO ai.channel_settings(company_id,channel,test_mode,test_users) VALUES($1,'instagram',false,'{}')`,[company]);
    await pool.query(`INSERT INTO ai.reply_templates(company_id,topic,title,matcher,body,enabled,autosend) VALUES($1,'liposakciya_ruk','Цена','Цена рук','Цена',true,true)`,[company]);
    await pool.query(`INSERT INTO ai.price_zones(company_id,zone_key,title,by_weight,price_moscow,price_kaspiysk,enabled) VALUES($1,'arms','Руки',false,222000,111000,true)`,[company]);
    await pool.query(`INSERT INTO ai.price_dialog(company_id,channel,thread_id,zones,asked_at,weight) VALUES($1,'instagram','scenario-fixture',ARRAY['arms'],clock_timestamp(),65)`,[company]);
    const before=(await pool.query('SELECT * FROM ai.price_dialog WHERE company_id=$1',[company])).rows;
    await request('put','/templates/:id/scenario',{expected_version:0,variants:[{...variant('unknown'),steps:[{type:'question',text:'Подтверждённый город?',expected:'city',after:'city'}]},variant('moscow','Москва ответ')]});
    const jev=vi.fn(async()=>({ok:true,json:async()=>({answers:{theme:{choice:'scenario_fixture',confidence:0.99}}})}));vi.stubGlobal('fetch',jev);
    let spy:ReturnType<typeof vi.spyOn>|undefined;
    try {
      const first=(await request('post','/reply',{text:'Расскажите об услуге',channel:'instagram',thread_id:'scenario-fixture'})).body;
      expect(first.action).toBe('sent');
      if(mode==='context_error') {
        expect((await deliver(first)).status).toBe(200);
        const original=pool.query.bind(pool);let failed=false;
        spy=vi.spyOn(pool,'query').mockImplementation((...args:any[])=>{
          if(!failed&&typeof args[0]==='string'&&args[0].includes('SELECT f.*,d.provider_ids')) {failed=true;return Promise.reject(new Error('fixture transient scenario context'));}
          return (original as any)(...args);
        }) as any;
      }
      jev.mockImplementation(async()=>({ok:true,json:async()=>({answers:{theme:{choice:'liposakciya_ruk',confidence:0.99}}})}));
      for(const text of ['Москва','Москва']) {
        expect((await request('post','/reply',{text,channel:'instagram',thread_id:'scenario-fixture'})).body).toMatchObject({action:'draft',reply:null});
        expect((await pool.query('SELECT * FROM ai.price_dialog WHERE company_id=$1',[company])).rows).toEqual(before);
      }
      expect((await pool.query('SELECT action,reply FROM ai.reply_log WHERE company_id=$1 ORDER BY id DESC LIMIT 2',[company])).rows).toEqual([{action:'draft',reply:null},{action:'draft',reply:null}]);
      const flows=(await pool.query('SELECT version::text FROM ai.scenario_flows WHERE company_id=$1',[company])).rows;
      expect(flows).toEqual(mode==='context_error'?[{version:'1'}]:[]);
    } finally {spy?.mockRestore();vi.unstubAllGlobals();}
  });
  it.each(['configured','no_variants'])('HTTP mixed legacy fence %s: A paused → B complete → A не вызывает legacy handler',async mode=>{
    await pool.query(`INSERT INTO instagram.threads(thread_id,company_id,username) VALUES('scenario-fixture',$1,'tester')`,[company]);
    await pool.query(`INSERT INTO ai.channel_settings(company_id,channel,test_mode,test_users) VALUES($1,'instagram',true,ARRAY['tester'])`,[company]);
    await pool.query(`INSERT INTO ai.reply_templates(company_id,topic,title,matcher,body,enabled,autosend) VALUES($1,'liposakciya_ruk','Цена рук','Цена рук','Цена',true,true)`,[company]);
    await pool.query(`INSERT INTO ai.price_zones(company_id,zone_key,title,by_weight,price_moscow,price_kaspiysk,enabled) VALUES($1,'arms','Руки',false,222000,111000,true)`,[company]);
    if(mode==='configured') await request('put','/templates/:id/scenario',{expected_version:0,variants:[variant()]});
    let entered!:()=>void, release!:()=>void;
    const waiting=new Promise<void>(r=>{entered=r;}),gate=new Promise<void>(r=>{release=r;});
    let calls=0;
    const jevApp=express();jevApp.use(express.json());
    jevApp.post('/',async(_req,res)=>{const first=++calls===1;if(first){entered();await gate;}res.json({answers:{theme:{choice:first?'liposakciya_ruk':'scenario_fixture',confidence:0.99}}});});
    const jevServer=jevApp.listen(0,'127.0.0.1');await new Promise<void>(r=>jevServer.once('listening',r));
    const jevUrl=`http://127.0.0.1:${(jevServer.address() as any).port}/`;
    vi.stubGlobal('fetch',vi.fn((_url,options)=>realFetch(jevUrl,options)));
    const handler=vi.spyOn(priceDialog,'handleMessage');
    let old:Promise<any>|undefined;
    try {
      old=http('POST','/reply',process.env.INTERNAL_TOKEN,{text:'Сколько стоит липосакция рук в Москве, вес 65 кг',channel:'instagram',thread_id:'scenario-fixture'});
      await waiting;
      expect((await pool.query('SELECT owner,version::text FROM ai.dialog_scenario WHERE company_id=$1',[company])).rows).toEqual([{owner:'legacy',version:'1'}]);
      if(mode==='no_variants') await request('put','/templates/:id/scenario',{expected_version:0,variants:[variant()]});
      const newer=await http('POST','/reply',process.env.INTERNAL_TOKEN,{text:'Услуга Москва новый запрос',channel:'instagram',thread_id:'scenario-fixture'});
      expect(newer.body.action).toBe('sent');expect((await deliver(newer.body,'mixed-newer-complete',true)).status).toBe(200);
      const snapshot=async()=>Promise.all(['ai.dialog_scenario','ai.scenario_flows','ai.scenario_deliveries','ai.price_dialog'].map(async table=>(await pool.query(`SELECT * FROM ${table} WHERE company_id=$1`,[company])).rows));
      const before=await snapshot();expect(before[0][0]).toMatchObject({owner:'other'});expect(before[1]).toHaveLength(1);
      release();const older=await old;
      expect(older).toMatchObject({status:200,body:{topic:'liposakciya_ruk',action:'draft',reply:null,confidence:0.99,reply_parts:[]}});
      expect(older.body.scenario_delivery).toBeUndefined();expect(calls).toBe(2);expect(handler).not.toHaveBeenCalled();
      expect(await snapshot()).toEqual(before);
    } finally {release();await old;handler.mockRestore();vi.unstubAllGlobals();await new Promise<void>(r=>jevServer.close(()=>r()));}
  });
  it.each(['existing','absent'])('HTTP legacy flow CAS %s: owner тот же, новый flow запрещает handler и DELETE старого price state',async mode=>{
    await pool.query(`INSERT INTO instagram.threads(thread_id,company_id,username) VALUES('scenario-fixture',$1,'tester')`,[company]);
    await pool.query(`INSERT INTO ai.channel_settings(company_id,channel,test_mode,test_users) VALUES($1,'instagram',true,ARRAY['tester'])`,[company]);
    await pool.query(`INSERT INTO ai.reply_templates(company_id,topic,title,matcher,body,enabled,autosend) VALUES($1,'liposakciya_ruk','Цена рук','Цена рук','Цена',true,true)`,[company]);
    await pool.query(`INSERT INTO ai.price_zones(company_id,zone_key,title,by_weight,price_moscow,price_kaspiysk,enabled) VALUES($1,'arms','Руки',false,222000,111000,true)`,[company]);
    await request('put','/templates/:id/scenario',{expected_version:0,variants:[variant()]});
    vi.stubGlobal('fetch',vi.fn(async()=>({ok:true,json:async()=>({answers:{theme:{choice:'scenario_fixture',confidence:0.99}}})})));
    let entered!:()=>void, release!:()=>void;
    const waiting=new Promise<void>(r=>{entered=r;}),gate=new Promise<void>(r=>{release=r;});
    const handler=vi.spyOn(priceDialog,'handleMessage');let pending:Promise<any>|undefined;
    try {
      const first=(await http('POST','/reply',process.env.INTERNAL_TOKEN,{text:'Услуга Москва',channel:'instagram',thread_id:'scenario-fixture'})).body;
      if(mode==='existing') expect((await deliver(first,'legacy-flow-initial',true)).status).toBe(200);
      await pool.query(`INSERT INTO ai.price_dialog(company_id,channel,thread_id,zones,asked_at,weight) VALUES($1,'instagram','scenario-fixture',ARRAY['arms'],clock_timestamp(),65)`,[company]);
      vi.stubGlobal('fetch',vi.fn(async()=>{entered();await gate;return {ok:true,json:async()=>({answers:{theme:{choice:'liposakciya_ruk',confidence:0.99}}})};}));
      pending=http('POST','/reply',process.env.INTERNAL_TOKEN,{text:'Сколько стоит липосакция рук в Москве, вес 65 кг',channel:'instagram',thread_id:'scenario-fixture'});
      await waiting;
      if(mode==='existing') await pool.query('UPDATE ai.scenario_flows SET version=version+1 WHERE company_id=$1',[company]);
      else expect((await deliver(first,'legacy-flow-late',true)).status).toBe(200);
      const snapshot=async()=>Promise.all(['ai.dialog_scenario','ai.scenario_flows','ai.scenario_deliveries','ai.price_dialog'].map(async table=>(await pool.query(`SELECT * FROM ${table} WHERE company_id=$1`,[company])).rows));
      const before=await snapshot();expect(before[0][0]).toMatchObject({owner:'other'});expect(before[3]).toHaveLength(1);
      release();expect(await pending).toMatchObject({status:200,body:{topic:'liposakciya_ruk',confidence:0.99,action:'draft',reply:null}});
      expect(handler).not.toHaveBeenCalled();expect(await snapshot()).toEqual(before);
    } finally {release();await pending;handler.mockRestore();vi.unstubAllGlobals();}
  });
  it.each(['configured','no_variants'])('HTTP unchanged legacy fallback %s: настоящий priced handler разрешён без нового owner',async mode=>{
    await pool.query(`INSERT INTO instagram.threads(thread_id,company_id,username) VALUES('scenario-fixture',$1,'tester')`,[company]);
    await pool.query(`INSERT INTO ai.channel_settings(company_id,channel,test_mode,test_users) VALUES($1,'instagram',true,ARRAY['tester'])`,[company]);
    await pool.query(`INSERT INTO ai.reply_templates(company_id,topic,title,matcher,body,enabled,autosend) VALUES($1,'liposakciya_ruk','Цена рук','Цена рук','Цена',true,true)`,[company]);
    await pool.query(`INSERT INTO ai.price_zones(company_id,zone_key,title,by_weight,price_moscow,price_kaspiysk,enabled) VALUES($1,'arms','Руки',false,222000,111000,true)`,[company]);
    if(mode==='configured') await request('put','/templates/:id/scenario',{expected_version:0,variants:[variant()]});
    const jev=vi.fn(async()=>({ok:true,json:async()=>({answers:{theme:{choice:'liposakciya_ruk',confidence:0.99}}})}));vi.stubGlobal('fetch',jev);
    const handler=vi.spyOn(priceDialog,'handleMessage');
    try {
      const d=await http('POST','/reply',process.env.INTERNAL_TOKEN,{text:'Сколько стоит липосакция рук в Москве, вес 65 кг',channel:'instagram',thread_id:'scenario-fixture'});
      expect(d).toMatchObject({status:200,body:{topic:'liposakciya_ruk',action:'sent',confidence:0.99}});expect(d.body.reply).toContain('222 000');
      expect(handler).toHaveBeenCalledTimes(1);expect(jev).toHaveBeenCalledTimes(1);
      expect((await pool.query('SELECT owner,version::text FROM ai.dialog_scenario WHERE company_id=$1',[company])).rows).toEqual([{owner:'legacy',version:'2'}]);
      expect((await pool.query('SELECT zones FROM ai.price_dialog WHERE company_id=$1',[company])).rows).toEqual([{zones:['arms']}]);
    } finally {handler.mockRestore();vi.unstubAllGlobals();}
  });
  it('HTTP delayed A → B delivered → release A: поздний Jev не захватывает нового owner',async()=>{
    await pool.query(`INSERT INTO instagram.threads(thread_id,company_id,username) VALUES('scenario-fixture',$1,'tester')`,[company]);
    await pool.query(`INSERT INTO ai.channel_settings(company_id,channel,test_mode,test_users) VALUES($1,'instagram',true,ARRAY['tester'])`,[company]);
    await request('put','/templates/:id/scenario',{expected_version:0,variants:[variant()]});
    let entered!:()=>void, release!:()=>void;
    const waiting=new Promise<void>(r=>{entered=r;});const gate=new Promise<void>(r=>{release=r;});
    let calls=0;
    const jev=vi.fn(async()=>{if(++calls===1){entered();await gate;}return {ok:true,json:async()=>({answers:{theme:{choice:'scenario_fixture',confidence:0.99}}})};});
    vi.stubGlobal('fetch',jev);
    let old:Promise<any>|undefined;
    try {
      old=http('POST','/reply',process.env.INTERNAL_TOKEN,{text:'Услуга Москва старый запрос',channel:'instagram',thread_id:'scenario-fixture'});
      await waiting;
      const newer=await http('POST','/reply',process.env.INTERNAL_TOKEN,{text:'Услуга Москва новый запрос',channel:'instagram',thread_id:'scenario-fixture'});
      expect(newer.body.action).toBe('sent');expect((await deliver(newer.body,'newer-complete',true)).status).toBe(200);
      const owner=(await pool.query('SELECT * FROM ai.dialog_scenario WHERE company_id=$1',[company])).rows;
      const flow=(await pool.query('SELECT * FROM ai.scenario_flows WHERE company_id=$1',[company])).rows;
      const permits=(await pool.query('SELECT * FROM ai.scenario_deliveries WHERE company_id=$1',[company])).rows;
      release();const older=await old;
      expect(older).toMatchObject({status:200,body:{action:'draft',reply:null,confidence:0.99}});
      expect(older.body.scenario_delivery).toBeUndefined();expect(jev).toHaveBeenCalledTimes(2);
      expect((await pool.query('SELECT * FROM ai.dialog_scenario WHERE company_id=$1',[company])).rows).toEqual(owner);
      expect((await pool.query('SELECT * FROM ai.scenario_flows WHERE company_id=$1',[company])).rows).toEqual(flow);
      expect((await pool.query('SELECT * FROM ai.scenario_deliveries WHERE company_id=$1',[company])).rows).toEqual(permits);
    } finally {release();await old;vi.unstubAllGlobals();}
  });
  it.each(['existing','absent'])('HTTP Jev snapshot: %s flow не обновляет expected version после Jev',async mode=>{
    await pool.query(`INSERT INTO instagram.threads(thread_id,company_id,username) VALUES('scenario-fixture',$1,'tester')`,[company]);
    await pool.query(`INSERT INTO ai.channel_settings(company_id,channel,test_mode,test_users) VALUES($1,'instagram',true,ARRAY['tester'])`,[company]);
    await request('put','/templates/:id/scenario',{expected_version:0,variants:[{...variant(),steps:[{type:'question',text:'Какой вес?',expected:'weight',after:'reply'},{type:'text',text:'Ответ после веса',after:'stop'}]}]});
    const response=()=>({ok:true,json:async()=>({answers:{theme:{choice:'scenario_fixture',confidence:0.99}}})});
    vi.stubGlobal('fetch',vi.fn(async()=>response()));
    let entered!:()=>void, release!:()=>void;
    const waiting=new Promise<void>(r=>{entered=r;});const gate=new Promise<void>(r=>{release=r;});
    let pending:Promise<any>|undefined;
    try {
      const first=(await http('POST','/reply',process.env.INTERNAL_TOKEN,{text:'Услуга Москва начало',channel:'instagram',thread_id:'scenario-fixture'})).body;
      if(mode==='existing') expect((await deliver(first,'snapshot-initial')).status).toBe(200);
      vi.stubGlobal('fetch',vi.fn(async()=>{entered();await gate;return response();}));
      pending=http('POST','/reply',process.env.INTERNAL_TOKEN,{text:mode==='existing'?'65 кг':'Услуга Москва поздняя',channel:'instagram',thread_id:'scenario-fixture'});
      await waiting;
      if(mode==='existing') await pool.query('UPDATE ai.scenario_flows SET version=version+1 WHERE company_id=$1',[company]);
      else await pool.query(`INSERT INTO ai.scenario_flows(company_id,channel,thread_id,version,template_id,settings_version,owner_version,state,delivered_permit,expires_at) SELECT company_id,channel,thread_id,1,template_id,settings_version,owner_version,'{}',permit,expires_at FROM ai.scenario_deliveries WHERE permit=$1`,[first.scenario_delivery.permit]);
      const owner=(await pool.query('SELECT * FROM ai.dialog_scenario WHERE company_id=$1',[company])).rows;
      const flow=(await pool.query('SELECT * FROM ai.scenario_flows WHERE company_id=$1',[company])).rows;
      const permits=(await pool.query('SELECT * FROM ai.scenario_deliveries WHERE company_id=$1',[company])).rows;
      release();const result=await pending;
      expect(result).toMatchObject({status:200,body:{action:'draft',reply:null,confidence:0.99}});expect(result.body.scenario_delivery).toBeUndefined();
      expect((await pool.query('SELECT * FROM ai.dialog_scenario WHERE company_id=$1',[company])).rows).toEqual(owner);
      expect((await pool.query('SELECT * FROM ai.scenario_flows WHERE company_id=$1',[company])).rows).toEqual(flow);
      expect((await pool.query('SELECT * FROM ai.scenario_deliveries WHERE company_id=$1',[company])).rows).toEqual(permits);
    } finally {release();await pending;vi.unstubAllGlobals();}
  });
  it('concurrent intents: только permit текущей owner CAS-версии разрешается на sink',async()=>{
    await pool.query(`INSERT INTO instagram.threads(thread_id,company_id) VALUES('scenario-fixture',$1)`,[company]);
    await pool.query(`INSERT INTO ai.channel_settings(company_id,channel,test_mode,test_users) VALUES($1,'instagram',false,'{}')`,[company]);
    await request('put','/templates/:id/scenario',{expected_version:0,variants:[variant()]});
    vi.stubGlobal('fetch',vi.fn(async()=>({ok:true,json:async()=>({answers:{theme:{choice:'scenario_fixture',confidence:0.99}}})})));
    try {
      const results=await Promise.all(['Услуга Москва первый','Услуга Москва второй'].map(text=>request('post','/reply',{text,channel:'instagram',thread_id:'scenario-fixture'})));
      const permits=results.map(x=>x.body).filter(d=>d.scenario_delivery);
      expect(permits.length).toBeGreaterThan(0);
      const authorized=[];
      for(const d of permits) authorized.push(await request('post','/scenario-authorize',{permit:d.scenario_delivery.permit,company_id:company,channel:'instagram',thread_id:'scenario-fixture',recipient_id:'scenario-fixture',part_index:0,payload:d.reply_parts[0],consume:false}));
      const allowed=authorized.filter(x=>x.status===200);
      expect(allowed.length).toBeLessThanOrEqual(1);
      if(allowed.length) {
        const grant=permits[authorized.findIndex(x=>x.status===200)].scenario_delivery.permit;
        expect((await pool.query(`SELECT p.owner_version=o.version AS same FROM ai.scenario_deliveries p JOIN ai.dialog_scenario o USING(company_id,channel,thread_id) WHERE p.permit=$1`,[grant])).rows[0].same).toBe(true);
      } else {
        // Поздний safe draft остаётся более новым решением и консервативно гасит старый permit.
        expect((await pool.query('SELECT action FROM ai.reply_log WHERE company_id=$1 ORDER BY id DESC LIMIT 1',[company])).rows[0].action).toBe('draft');
      }
      expect((await pool.query('SELECT * FROM ai.scenario_flows WHERE company_id=$1',[company])).rows).toHaveLength(0);
    } finally {vi.unstubAllGlobals();}
  });
  it('flow CAS отказывает на sink до позднего ACK без consume и перезаписи конкурирующего состояния',async()=>{
    await pool.query(`INSERT INTO instagram.threads(thread_id,company_id) VALUES('scenario-fixture',$1)`,[company]);
    await pool.query(`INSERT INTO ai.channel_settings(company_id,channel,test_mode,test_users) VALUES($1,'instagram',false,'{}')`,[company]);
    await request('put','/templates/:id/scenario',{expected_version:0,variants:[variant()]});
    vi.stubGlobal('fetch',vi.fn(async()=>({ok:true,json:async()=>({answers:{theme:{choice:'scenario_fixture',confidence:0.99}}})})));
    try {
      const first=(await request('post','/reply',{text:'Услуга Москва первая',channel:'instagram',thread_id:'scenario-fixture'})).body;
      expect((await deliver(first)).status).toBe(200);
      const second=(await request('post','/reply',{text:'Услуга Москва новая',channel:'instagram',thread_id:'scenario-fixture'})).body;
      await pool.query('UPDATE ai.scenario_flows SET version=version+1 WHERE company_id=$1',[company]);
      const before=(await pool.query('SELECT * FROM ai.scenario_flows WHERE company_id=$1',[company])).rows;
      expect((await request('post','/scenario-authorize',{permit:second.scenario_delivery.permit,company_id:company,channel:'instagram',thread_id:'scenario-fixture',recipient_id:'scenario-fixture',part_index:0,payload:second.reply_parts[0],consume:true})).status).toBe(409);
      expect((await request('post','/scenario-delivered',{permit:second.scenario_delivery.permit,channel:'instagram',thread_id:'scenario-fixture',parts:second.reply_parts,provider_ids:['late-cas-proof']})).status).toBe(409);
      expect((await pool.query('SELECT consumed FROM ai.scenario_deliveries WHERE permit=$1',[second.scenario_delivery.permit])).rows[0].consumed).toBe(0);
      expect((await pool.query('SELECT * FROM ai.scenario_flows WHERE company_id=$1',[company])).rows).toEqual(before);
      expect((await pool.query('SELECT delivered_at FROM ai.scenario_deliveries WHERE permit=$1',[second.scenario_delivery.permit])).rows[0].delivered_at).toBeNull();
    } finally {vi.unstubAllGlobals();}
  });
  it('unconfigured Jev outcome не переклассифицируется вторым вызовом в разрешённую тему',async()=>{
    await pool.query(`INSERT INTO instagram.threads(thread_id,company_id) VALUES('scenario-fixture',$1)`,[company]);
    await request('put','/templates/:id/scenario',{expected_version:0,variants:[variant()]});
    const response=(topic:string,confidence:number)=>({ok:true,json:async()=>({answers:{theme:{choice:topic,confidence}}})});
    const jev=vi.fn().mockResolvedValueOnce(response('manual_review',0.4)).mockResolvedValue(response('scenario_fixture',0.99));
    vi.stubGlobal('fetch',jev);
    try {
      expect((await request('post','/reply',{text:'Сомнительный новый вопрос',channel:'instagram',thread_id:'scenario-fixture'})).body).toMatchObject({topic:'manual_review',confidence:0.4,action:'draft',reply:null});
      expect(jev).toHaveBeenCalledTimes(1);
    } finally {vi.unstubAllGlobals();}
  });
  it('legacy snapshot, атомарный CAS и изоляция tenant без изменения parent gates', async () => {
    expect(await request('get','/templates/:id/scenario')).toEqual({status:200,body:{template_id:template,version:0,variants:[]}});
    expect(await request('get','/templates/:id/scenario',{},other)).toMatchObject({status:404});
    const saved = await request('put','/templates/:id/scenario',{expected_version:0,variants:[variant()]});
    expect(saved).toMatchObject({status:200,body:{template_id:template,version:1,variants:[variant()]}});
    const race = await Promise.all([1,2].map(n=>request('put','/templates/:id/scenario',{expected_version:1,variants:[variant('moscow',`Текст ${n}`)]})));
    expect(race.map(r=>r.status).sort()).toEqual([200,409]);
    expect(race.find(r=>r.status===409)?.body.code).toBe('SCENARIO_CHANGED');
    expect((await request('get','/templates/:id/scenario')).body.version).toBe(2);
    expect((await pool.query('SELECT enabled,autosend,body FROM ai.reply_templates WHERE id=$1',[template])).rows[0]).toEqual({enabled:true,autosend:true,body:'Legacy'});
  });
});
