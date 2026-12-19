import { it, expect, vi } from 'vitest';
import express from 'express';
import { Pool } from 'pg';
import { readFileSync } from 'node:fs';
import { SignJWT } from 'jose';
import { config } from '../config';
import { authenticate,errorHandler } from '../middleware';

it.skipIf(process.env.CONTROL_PG!=='1')('изоляция, подтверждение текста, снятие услуги и архив', async()=>{
 const db=new Pool({host:'127.0.0.1',port:55629,user:'atomic_fixture',database:'samaya_control_test'});
 const id='00000000-0000-0000-0000-000000000001';
 try {
 expect((await db.query('select current_database() db')).rows[0].db).toBe('samaya_control_test');
 await db.query(`DROP SCHEMA IF EXISTS ai CASCADE; DROP SCHEMA IF EXISTS instagram CASCADE;
 CREATE SCHEMA ai; CREATE SCHEMA instagram;
 CREATE TABLE ai.price_zones(company_id uuid,zone_key text,title text,enabled boolean,updated_at timestamptz,primary key(company_id,zone_key));
 CREATE TABLE ai.reply_templates(company_id uuid,id uuid default gen_random_uuid(),topic text,title text,enabled boolean,autosend boolean,body text,matcher text,shortcut text,updated_at timestamptz);
 CREATE TABLE ai.channel_settings(company_id uuid,channel text,test_mode boolean,test_users text[]);
 CREATE TABLE ai.template_scenarios(company_id uuid,template_id uuid,variants jsonb);
 CREATE TABLE instagram.threads(company_id uuid,thread_id text,ai_draft text,ai_draft_at timestamptz,ai_safe boolean);
 INSERT INTO ai.price_zones VALUES ('${id}','chin','второй подбородок',true),(gen_random_uuid(),'chin','другой салон',true),('${id}','contour_lift','Contour Lift',true),('${id}','arms','Руки',true);
 INSERT INTO ai.reply_templates(company_id,topic,title,enabled,autosend,body,matcher) VALUES ('${id}','greeting','Приветствие',true,true,'Здравствуйте!',''),('${id}','liposakciya_ruk','Цена',true,true,'Текст','галифе, подбородок, колени');
 INSERT INTO instagram.threads VALUES ('${id}','a','Подбородок — 150 000 ₽'),('${id}','b','Contour Lift овал лица'),('${id}','c','Руки — стоимость'),(gen_random_uuid(),'d','Подбородок — 150 000 ₽');`);
 const file='../../database/migrations/092_ai_service_control.sql';
 const migration=readFileSync(file,'utf8');await db.query(migration);await db.query(migration);
 expect((await db.query(`select enabled from ai.price_zones where zone_key='chin' order by company_id=$1 desc`,[id])).rows).toEqual([{enabled:false},{enabled:true}]);
 expect((await db.query('select thread_id from instagram.threads where ai_draft is null')).rows).toEqual([{thread_id:'a'}]);
 expect((await db.query('select matcher from ai.reply_templates where topic=$1',['liposakciya_ruk'])).rows[0].matcher).toBe('галифе, колени');
 vi.doMock('../db',()=>({pool:db}));
 const app=express();app.use(express.json(),authenticate,(await import('../routes/ai-control')).default,errorHandler);
 const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
 try {
 async function call(path='',data?:object,role='owner'){
 const token=await new SignJWT({company_id:id,sub:id,type:'access',role,permissions:{'ai.manage':true}}).setProtectedHeader({alg:'HS256'}).sign(new TextEncoder().encode(config.JWT_SECRET));
 const res=await fetch('http://127.0.0.1:'+(server.address() as any).port+'/'+path,{method:data?path==='welcome'?'PUT':'POST':'GET',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify(data)});return {status:res.status,...await res.json() as any};}
 const welcome={enabled:true,body:'Здравствуйте!'};
 expect((await call('welcome',welcome,'admin')).status).toBe(403);
 expect((await call('welcome',{...welcome,body:'Другой текст'})).status).toBe(409);
 expect((await call('welcome',welcome)).status).toBe(200);
 expect((await call()).welcome).toMatchObject({approved:true,first_only:true});
 expect((await call()).welcome).not.toHaveProperty('idle_days');
 await db.query(`update ai.reply_templates set body='Новый' where topic='greeting'`);
 expect((await call()).welcome.approved).toBe(false);
 const payload={zone_key:'arms',aliases:['руки'],replacement_key:null,confirm:true};
 expect((await call('retire',payload,'admin')).status).toBe(403);
 expect((await call('retire',{...payload,replacement_key:'chin'})).status).toBe(409);
 expect((await call('retire',payload)).status).toBe(200);
 expect((await call()).services.find((s:any)=>s.zone_key==='arms')).toMatchObject({retired:true,enabled:false,archived_count:1});
 await expect(db.query(`update ai.price_zones set enabled=true where zone_key='arms'`)).rejects.toThrow();
 }finally{server.close();}
 }finally{await db.end();}
});
