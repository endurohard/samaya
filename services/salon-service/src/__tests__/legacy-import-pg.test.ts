import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import type { Server } from 'node:http';
import { SignJWT } from 'jose';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { config } from '../config';
const enabled=!!process.env.CONTOUR_TEST_DATABASE_URL;
vi.hoisted(()=>{process.env.JWT_SECRET='legacy-import-local-fixture-no-production';process.env.MEDIA_DIR=(process.env.TMPDIR||process.cwd())+'/samaya-legacy-import-'+process.pid;});
vi.mock('../db',async()=>{
  const url=process.env.CONTOUR_TEST_DATABASE_URL;
  if(!url) return {pool:{end:vi.fn()}};
  const target=new URL(url);
  if(target.protocol!=='postgresql:'||target.search||target.hash||target.hostname!=='127.0.0.1'||target.port!=='56439'||target.pathname!=='/samaya_contour_city_test') throw new Error('Только изолированная локальная БД');
  const {Pool}=await import('pg');return {pool:new Pool({connectionString:url,max:1,connectionTimeoutMillis:1000})};
});
import { pool } from '../db';
import router from '../routes/ai';
import { errorHandler } from '../middleware';
const company='10000000-0000-4000-8000-0000000000a1',other='10000000-0000-4000-8000-0000000000a2';
let server:Server,base:string,id:string;
const matcher='Приветствие без нового вопроса';
const body='Здравствуйте!\n--- текст\nЧем можем помочь?';
async function jwt(role='owner',tenant=company,permissions?:Record<string,boolean>) {
  return new SignJWT({company_id:tenant,role,type:'access',permissions}).setProtectedHeader({alg:'HS256'}).setSubject('local-legacy-import').setIssuedAt().setExpirationTime('5m').sign(new TextEncoder().encode(process.env.JWT_SECRET));
}
async function http(method:string,suffix='/legacy-import',payload?:unknown,token?:string|null) {
  const auth=token===undefined?await jwt():token;
  const r=await fetch(`${base}/templates/${id}/scenario${suffix}`,{method,headers:{...(auth?{authorization:`Bearer ${auth}`} : {}),...(payload===undefined?{}:{'content-type':'application/json'})},...(payload===undefined?{}:{body:JSON.stringify(payload)})});
  const text=await r.text();let result:any;try {result=JSON.parse(text);} catch {result=text;}
  return {status:r.status,body:result};
}
async function state() {
  const parent=(await pool.query('SELECT * FROM ai.reply_templates WHERE id=$1',[id])).rows[0];
  const settings=(await pool.query('SELECT * FROM ai.template_scenarios WHERE company_id=$1',[company])).rows;
  const assets=(await pool.query('SELECT * FROM ai.scenario_assets WHERE company_id=$1',[company])).rows;
  return {parent,settings,assets};
}
async function photo(template=id,tenant=company) {
  const r=await fetch(`${base}/templates/${template}/scenario/image`,{method:'POST',headers:{authorization:`Bearer ${await jwt('owner',tenant)}`,'content-type':'image/png'},body:Buffer.from('local-owned-photo')});
  expect(r.status).toBe(200);const {asset}=await r.json() as any;return asset as string;
}
const photoPath=(asset:string)=>path.join(config.MEDIA_DIR,'ai-templates',asset+'.png');
const mediaDir=(process.env.TMPDIR||process.cwd())+'/samaya-legacy-import-'+process.pid;
async function clean(){await pool.query('DELETE FROM ai.reply_templates WHERE company_id=ANY($1::uuid[])',[[company,other]]);}
describe.skipIf(!enabled)('Импорт существующего ответа: настоящий HTTP + PostgreSQL',()=>{
  beforeAll(async()=>{
    expect((await pool.query('SELECT current_database() AS name,inet_server_port() AS port,host(inet_server_addr()) AS host')).rows[0]).toEqual({name:'samaya_contour_city_test',port:56439,host:'127.0.0.1'});
    const app=express();app.use(express.json());app.use('/ai',router);app.use(errorHandler);
    server=app.listen(0,'127.0.0.1');await new Promise<void>(resolve=>server.once('listening',resolve));base=`http://127.0.0.1:${(server.address() as any).port}/ai`;
  });
  beforeEach(async()=>{await clean();id=(await pool.query(`INSERT INTO ai.reply_templates(company_id,topic,title,matcher,body,enabled,autosend) VALUES($1,'greeting','Приветствие',$2,$3,true,true) RETURNING id`,[company,matcher,body])).rows[0].id;});
  afterAll(async()=>{
    if(server) await new Promise<void>(resolve=>server.close(()=>resolve()));
    await clean();await pool.end();
    expect(config.MEDIA_DIR).toBe(mediaDir);
    await fsp.rm(mediaDir,{recursive:true,force:true});
  });
  it('импорт сохраняет точный common в одной транзакции max=1; approval только отдельным старым PUT',async()=>{
    const before=await state();const p=(await http('GET')).body;
    const imported=await http('POST','/legacy-import',{expected_version:p.expected_version,source_revision:p.source_revision});
    expect(imported).toEqual({status:200,body:{template_id:id,version:1,variants:[p.candidate]}});
    expect((await http('GET','')).body).toEqual(imported.body);
    expect((await state()).parent).toEqual(before.parent);
    expect((await state()).assets).toEqual(before.assets);
    expect(imported.body.variants[0].test_exempt).toBe(false);
    const approved={...p.candidate,test_exempt:true};
    expect((await http('PUT','',{expected_version:1,variants:[approved]},await jwt('staff',company,{'ai.manage':true}))).status).toBe(403);
    expect((await http('PUT','',{expected_version:1,variants:[approved]})).body).toEqual({template_id:id,version:2,variants:[approved]});
    expect((await http('POST','/legacy-import',{expected_version:0,source_revision:p.source_revision})).status).toBe(409);
    expect((await http('POST','/legacy-import',{expected_version:2,source_revision:p.source_revision})).status).toBe(409);
    expect((pool as any).totalCount).toBe(1);expect((pool as any).waitingCount).toBe(0);
  });
  it.each(['hours','address','thanks'])('подтверждённая статическая тема %s переносится без переименования',async topic=>{
    await pool.query('UPDATE ai.reply_templates SET topic=$2 WHERE id=$1',[id,topic]);
    const p=(await http('GET')).body;expect(p.eligible).toBe(true);
    expect((await http('POST','/legacy-import',{expected_version:0,source_revision:p.source_revision})).body.variants).toEqual([p.candidate]);
  });
  it.each(['liposakciya_ruk','price_belly','price_arms','arms_interest','price_all_zones','price_chin','contour_lift','price_quote_texts','legs_intro','legs_method','holka_shoulders','booking','urgent','medical','complaint','jobs','price','manual_review','notification','unknown'])('динамическая/ручная/неизвестная тема %s закрыта',async topic=>{
    await pool.query('UPDATE ai.reply_templates SET topic=$2 WHERE id=$1',[id,topic]);
    const before=await state(),p=(await http('GET')).body;
    expect(p).toMatchObject({eligible:false,candidate:null,reason_code:'UNSUPPORTED_TOPIC',message:expect.stringMatching(/[А-Яа-я]/)});
    expect((await http('POST','/legacy-import',{expected_version:0,source_revision:p.source_revision})).status).toBe(400);
    expect(await state()).toEqual(before);
  });
  it.each(['AI_PRICE_TOPIC','AI_LL_PRICE_TOPICS','AI_PRICE_TEXTS_TOPIC','AI_LEGS_INTRO_TOPIC','AI_LEGS_METHOD_TOPIC','AI_HOLKA_TOPIC'])('env %s может зарезервировать даже greeting',async key=>{
    const old=process.env[key];process.env[key]=key==='AI_LL_PRICE_TOPICS'?'hours, greeting ,thanks':'greeting';
    try {const p=(await http('GET')).body;expect(p).toMatchObject({eligible:false,candidate:null,reason_code:'UNSUPPORTED_TOPIC'});
      expect((await http('POST','/legacy-import',{expected_version:0,source_revision:p.source_revision})).status).toBe(400);
    } finally {if(old===undefined) delete process.env[key];else process.env[key]=old;}
  });
  it.each(['','   ','Здравствуйте, {name}','Цена {цена:arms}','Токен {price}','{{unknown}}','<b>Здравствуйте</b>','![Фото](https://example.test/a.png)','--- текст: потеряется\nОтвет','--- фото: ../secret','--- фото:','--- фтоо: missing','--- текст\n--- текст\nОтвет','Ответ\n--- текст','а'.repeat(1001),Array.from({length:41},()=> '--- текст\nа').join('\n'), 'а'.repeat(990)+'\n--- текст\n'+'б'.repeat(1000)+'\n--- текст\nв'])('не обрезает и не импортирует небезопасное содержимое %#',async content=>{
    await pool.query('UPDATE ai.reply_templates SET body=$2 WHERE id=$1',[id,content]);
    const before=await state(),p=(await http('GET')).body;
    expect(p).toMatchObject({eligible:false,candidate:null,message:expect.stringMatching(/[А-Яа-я]/)});
    expect((await http('POST','/legacy-import',{expected_version:0,source_revision:p.source_revision})).status).toBe(400);
    expect(await state()).toEqual(before);
  });
  it.each(['', ' ', 'а'.repeat(4001),' Условие '])('недопустимый matcher не нормализуется молча %#',async value=>{
    await pool.query('UPDATE ai.reply_templates SET matcher=$2 WHERE id=$1',[id,value]);
    expect((await http('GET')).body).toMatchObject({eligible:false,candidate:null});
  });
  it.each(['а'.repeat(1000),Array.from({length:40},()=> '--- текст\nа?').join('\n'),'а'.repeat(994)+'\n--- текст\n'+'б'.repeat(995)])('точные пределы содержимого допускаются %#',async content=>{
    await pool.query('UPDATE ai.reply_templates SET body=$2 WHERE id=$1',[id,content]);
    const p=(await http('GET')).body;expect(p.eligible).toBe(true);
    const saved=await http('POST','/legacy-import',{expected_version:0,source_revision:p.source_revision});
    expect(saved).toMatchObject({status:200,body:{variants:[p.candidate]}});
    expect(p.candidate.steps.every((s:any)=>s.type==='text'&&!('expected' in s))).toBe(true);
    expect((await state()).parent.body).toBe(content);
  });
  it.each([[false,true],[true,false],[false,false]])('parent gates %s/%s наследуются, но не включаются',async(enabled,autosend)=>{
    await pool.query('UPDATE ai.reply_templates SET enabled=$2,autosend=$3 WHERE id=$1',[id,enabled,autosend]);
    const before=await state(),p=(await http('GET')).body;
    expect(p).toMatchObject({eligible:true,candidate:{enabled,autosend,test_exempt:false}});expect(p.warnings.length).toBeGreaterThan(0);
    expect((await http('POST','/legacy-import',{expected_version:0,source_revision:p.source_revision})).status).toBe(200);
    expect((await state()).parent).toEqual(before.parent);
  });
  it('только уже owned фото с совпавшим hash переносится в исходном порядке без новой metadata',async()=>{
    const asset=await photo();await pool.query('UPDATE ai.reply_templates SET body=$2 WHERE id=$1',[id,`Первое\n--- фото: ${asset}\n--- текст\nПоследнее?`]);
    const before=await state(),p=(await http('GET')).body;
    expect(p).toMatchObject({eligible:true,candidate:{steps:[{type:'text',text:'Первое',after:'auto'},{type:'photo',asset,after:'auto'},{type:'text',text:'Последнее?',after:'stop'}]}});
    expect(await state()).toEqual(before);
    expect((await http('POST','/legacy-import',{expected_version:0,source_revision:p.source_revision})).body).toEqual({template_id:id,version:1,variants:[p.candidate]});
    expect((await state()).assets).toEqual(before.assets);expect((await state()).parent).toEqual(before.parent);
  });
  it.each(['unknown','foreign-tenant','foreign-template','missing-bytes','changed-bytes','changed-hash','empty-bytes','oversize-bytes'])('недоказанное фото %s не импортируется и не получает metadata',async mode=>{
    let asset='unknown-legacy';
    if(mode.startsWith('foreign')) {
      const tenant=mode==='foreign-tenant'?other:company;
      const otherId=(await pool.query(`INSERT INTO ai.reply_templates(company_id,topic,title,matcher,body) VALUES($1,'another','Другой','Условие','Ответ') RETURNING id`,[tenant])).rows[0].id;
      asset=await photo(otherId,tenant);
    } else if(mode!=='unknown') asset=await photo();
    if(mode==='missing-bytes') await fsp.unlink(photoPath(asset));
    if(mode==='changed-bytes') await fsp.writeFile(photoPath(asset),'other-bytes');
    if(mode==='changed-hash') await pool.query('UPDATE ai.scenario_assets SET sha256=$2 WHERE asset=$1',[asset,'0'.repeat(64)]);
    if(mode==='empty-bytes'||mode==='oversize-bytes') {
      const bytes=Buffer.alloc(mode==='empty-bytes'?0:25*1024*1024+1);
      await fsp.writeFile(photoPath(asset),bytes);
      await pool.query('UPDATE ai.scenario_assets SET sha256=$2 WHERE asset=$1',[asset,createHash('sha256').update(bytes).digest('hex')]);
    }
    await pool.query('UPDATE ai.reply_templates SET body=$2 WHERE id=$1',[id,`Текст\n--- фото: ${asset}`]);
    const before=await state(),p=(await http('GET')).body;
    expect(p).toMatchObject({eligible:false,candidate:null,reason_code:'UNVERIFIED_PHOTO',message:expect.stringContaining('загрузите')});
    expect((await http('POST','/legacy-import',{expected_version:0,source_revision:p.source_revision})).status).toBe(400);
    expect(await state()).toEqual(before);
  });
  it.each(['bytes','metadata','deleted','file-deleted','replaced'])('изменение источника фото %s после preview даёт 409 без writes',async mode=>{
    const asset=await photo();await pool.query('UPDATE ai.reply_templates SET body=$2 WHERE id=$1',[id,`--- фото: ${asset}`]);
    const p=(await http('GET')).body;expect(p.eligible).toBe(true);
    if(mode==='bytes') await fsp.writeFile(photoPath(asset),'changed-photo');
    if(mode==='metadata') await pool.query('UPDATE ai.scenario_assets SET sha256=$2 WHERE asset=$1',[asset,'1'.repeat(64)]);
    if(mode==='deleted') await pool.query('DELETE FROM ai.scenario_assets WHERE asset=$1',[asset]);
    if(mode==='file-deleted') await fsp.unlink(photoPath(asset));
    if(mode==='replaced') {
      const bytes=Buffer.from('valid-new-owned-photo');await fsp.writeFile(photoPath(asset),bytes);
      await pool.query('UPDATE ai.scenario_assets SET sha256=$2 WHERE asset=$1',[asset,createHash('sha256').update(bytes).digest('hex')]);
      expect((await http('GET')).body.eligible).toBe(true);
    }
    const before=await state();
    expect((await http('POST','/legacy-import',{expected_version:0,source_revision:p.source_revision})).status).toBe(409);
    expect(await state()).toEqual(before);
  });
  it.each(['body','matcher','topic','enabled','autosend'])('source revision закрывает изменение %s после preview',async field=>{
    const p=(await http('GET')).body;
    const values:Record<string,unknown>={body:'Новый ответ',matcher:'Другое условие',topic:'thanks',enabled:false,autosend:false};
    const r=await fetch(`${base}/templates/${id}`,{method:'PUT',headers:{authorization:`Bearer ${await jwt()}`,'content-type':'application/json'},body:JSON.stringify({[field]:values[field]})});
    expect(r.status).toBe(200);const before=await state();
    expect(await http('POST','/legacy-import',{expected_version:0,source_revision:p.source_revision})).toMatchObject({status:409,body:{code:'LEGACY_SOURCE_CHANGED'}});
    expect(await state()).toEqual(before);
  });
  it('сохранённая пустая конфигурация тоже имеет CAS; import version+1 без второго checkout',async()=>{
    const p=(await http('GET')).body;
    expect((await http('PUT','',{expected_version:0,variants:[]})).body).toEqual({template_id:id,version:1,variants:[]});
    expect((await http('POST','/legacy-import',{expected_version:0,source_revision:p.source_revision})).status).toBe(409);
    const current=(await http('GET')).body;expect(current.expected_version).toBe(1);
    expect((await http('POST','/legacy-import',{expected_version:1,source_revision:current.source_revision})).body).toEqual({template_id:id,version:2,variants:[current.candidate]});
  });
  it('параллельные POST: ровно один import, остальные 409 и один settings row',async()=>{
    const p=(await http('GET')).body,payload={expected_version:0,source_revision:p.source_revision};
    const results=await Promise.all(Array.from({length:4},()=>http('POST','/legacy-import',payload)));
    expect(results.map(x=>x.status).sort()).toEqual([200,409,409,409]);
    expect((await state()).settings).toHaveLength(1);
    expect((await http('GET','')).body).toEqual(results.find(x=>x.status===200)!.body);
    expect((pool as any).totalCount).toBe(1);expect((pool as any).waitingCount).toBe(0);
  });
  it('HTTP auth/RBAC/tenant на GET и POST, manager import не даёт exemption',async()=>{
    const p=(await http('GET')).body,payload={expected_version:0,source_revision:p.source_revision};
    const before=await state();
    for(const method of ['GET','POST']) {
      const input=method==='POST'?payload:undefined;
      expect((await http(method,'/legacy-import',input,null)).status).toBe(401);
      expect((await http(method,'/legacy-import',input,await jwt('staff',company,{}))).status).toBe(403);
      expect((await http(method,'/legacy-import',input,await jwt('owner',other))).status).toBe(404);
    }
    const viewer=await jwt('staff',company,{'ai.view':true});
    expect((await http('GET','/legacy-import',undefined,viewer)).status).toBe(200);
    expect((await http('POST','/legacy-import',payload,viewer)).status).toBe(403);
    expect(await state()).toEqual(before);
    const manager=await jwt('staff',company,{'ai.manage':true});
    expect((await http('POST','/legacy-import',payload,manager)).body.variants[0].test_exempt).toBe(false);
  });
  it('revision привязан к tenant и template, а не только одинаковому тексту',async()=>{
    const original=id,p=(await http('GET')).body;
    for(const tenant of [company,other]) {
      id=(await pool.query(`INSERT INTO ai.reply_templates(company_id,topic,title,matcher,body,enabled,autosend) VALUES($1,$2,'Другой',$3,$4,true,true) RETURNING id`,[tenant,tenant===company?'hours':'greeting',matcher,body])).rows[0].id;
      const token=await jwt('owner',tenant),own=(await http('GET','/legacy-import',undefined,token)).body;
      expect(own.eligible).toBe(true);expect(own.source_revision).not.toBe(p.source_revision);
      expect((await http('POST','/legacy-import',{expected_version:0,source_revision:p.source_revision},token)).status).toBe(409);
    }
    id=original;expect((await state()).settings).toEqual([]);
  });
  it.each([{candidate:{}},{variants:[]},{test_exempt:true},{enabled:true},{autosend:true},{company_id:other},{unknown:true},{expected_version:'0'},{expected_version:-1},{expected_version:0.1},{expected_version:2147483647},{source_revision:'x'},{source_revision:'0'.repeat(63)},{source_revision:null}])('strict POST не принимает caller metadata/flags/exemption %#',async extra=>{
    const p=(await http('GET')).body,before=await state();
    expect((await http('POST','/legacy-import',{expected_version:0,source_revision:p.source_revision,...extra})).status).toBe(400);
    expect(await state()).toEqual(before);
  });
  it.each([null,{},[],{expected_version:0},{source_revision:'0'.repeat(64)}])('strict POST требует оба поля %#',async value=>{
    const before=await state();expect((await http('POST','/legacy-import',value)).status).toBe(400);expect(await state()).toEqual(before);
  });
  it('preview только читает и сохраняет старую точную форму Snapshot',async()=>{
    const before=await state();
    const result=await http('GET');
    expect(result.status).toBe(200);
    expect(Object.keys(result.body).sort()).toEqual(['template_id','expected_version','eligible','reason_code','message','source_revision','candidate','warnings'].sort());
    expect(result.body).toMatchObject({template_id:id,expected_version:0,eligible:true,source_revision:expect.stringMatching(/^[a-f0-9]{64}$/),candidate:{city:'common',matcher,enabled:true,autosend:true,test_exempt:false,steps:[{type:'text',text:'Здравствуйте!',after:'auto'},{type:'text',text:'Чем можем помочь?',after:'stop'}]},warnings:[]});
    expect((await http('GET')).body).toEqual(result.body);
    expect(await state()).toEqual(before);
    expect((await http('GET','')).body).toEqual({template_id:id,version:0,variants:[]});
    expect((pool as any).options.max).toBe(1);
  });
});
