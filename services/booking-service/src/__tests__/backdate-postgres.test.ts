import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomUUID } from 'node:crypto';
import { readFile, mkdir } from 'node:fs/promises';
import { SignJWT } from 'jose';
vi.mock('../db', async () => {
  const { Pool } = await import('pg');
  const connectionString = process.env.BACKDATE_TEST_DATABASE_URL;
  if (connectionString) {
    const u = new URL(connectionString);
    if (u.hostname !== '127.0.0.1' || u.port !== '55591' || u.pathname !== '/samaya_backdate_test' || u.username !== 'backdate_test') {
      throw new Error('Только собственная loopback fixture backdate_test@127.0.0.1:55591/samaya_backdate_test');
    }
  }
  return { pool: new Pool({ connectionString: connectionString ?? 'postgres://invalid', max: 4 }) };
});
vi.mock('../notify', () => ({ notifyMasterNewBooking: vi.fn() }));
import { pool } from '../db';
import { app } from '../index';
import { notifyMasterNewBooking } from '../notify';
const company=randomUUID(), foreign=randomUUID(), user=randomUUID();
let master:string, services:string[], clientId:string, server:Server, url:string;
const grant={'bookings.view':true,'bookings.add':true,'bookings.backdate':true};
describe.skipIf(!process.env.BACKDATE_TEST_DATABASE_URL)('реальный production mount + JWT + guarded PG: backdate',()=>{
 beforeAll(async()=>{
  await new Promise<void>(resolve=>{server=app.listen(0,'127.0.0.1',resolve);});
  url=`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/bookings`;
 });
 async function cleanup(){
  for(const table of ['bookings.notification_outbox','bookings.booking_events_outbox','bookings.time_blocks','bookings.bookings','salons.masters','salons.services','clients.clients','salons.company_profile']) {
   await pool.query(`DELETE FROM ${table} WHERE company_id=$1`,[company]);
  }
 }
 afterAll(async()=>{vi.restoreAllMocks();await cleanup();await pool.end();server?.close();});
 beforeEach(async()=>{
  vi.spyOn(Date,'now').mockReturnValue(Date.parse('2026-12-09T15:30:00Z'));
  vi.mocked(notifyMasterNewBooking).mockClear();
  await cleanup();master=randomUUID();services=[randomUUID(),randomUUID()];clientId=randomUUID();
  await pool.query(`INSERT INTO salons.company_profile(company_id,timezone,settings_jsonb) VALUES($1,'Europe/Moscow','{"notifications":{"wa_reminder":true,"email_reminder":true,"wa_confirm":true,"email_confirm":true}}')`,[company]);
  await pool.query(`INSERT INTO salons.masters(id,company_id,user_id,display_name) VALUES($1,$2,$3,'backdate-local-test')`,[master,company,user]);
  for(const id of services)await pool.query(`INSERT INTO salons.services(id,company_id,name,price,duration_minutes) VALUES($1,$2,$3,1000,60)`,[id,company,'backdate-local-'+id]);
  await pool.query(`INSERT INTO clients.clients(id,company_id,phone,full_name) VALUES($1,$2,'+79990009991','backdate-local-test')`,[clientId,company]);
  await pool.query(`INSERT INTO salons.master_schedules(company_id,master_id,work_date,start_time,end_time,city) VALUES($1,$2,'2026-12-09','10:00','20:00','Москва'),($1,$2,'2099-01-05','10:00','20:00','Москва')`,[company,master]);
 });
 async function jwt(role='admin',permissions:Record<string,boolean>=grant,extra:Record<string,any>={},secret=process.env.JWT_SECRET!){
  return new SignJWT({sub:user,company_id:company,role,permissions,type:'access',...extra}).setProtectedHeader({alg:'HS256'}).setExpirationTime(extra.exp??new Date('2099-01-01')).sign(new TextEncoder().encode(secret));
 }
 const query=()=>'?'+new URLSearchParams({company_id:company,master_id:master,date:'2026-12-09',service_ids:services.join(','),city:'Москва'});
 const body=()=>({master_id:master,client_id:clientId,service_ids:services,starts_at:'2026-12-09T08:00:00Z',city:'Москва'});
 async function call(path:string,token?:string,payload?:any,method=payload?'POST':'GET'){
  const r=await fetch(url+path,{method,headers:{'Content-Type':'application/json',...(token?{Authorization:`Bearer ${token}`}:{})},body:payload&&JSON.stringify(payload)});
  return {status:r.status,body:await r.json()};
 }
 async function counts(){
  const out:Record<string,number>={};
  for(const table of ['bookings.bookings','clients.clients','bookings.booking_events_outbox','bookings.notification_outbox','bookings.booking_payments','clients.balance_operations','clients.bonus_operations','salary.accruals'])out[table]=Number((await pool.query(`SELECT COUNT(*) FROM ${table} WHERE company_id=$1`,[company])).rows[0].count);
  return out;
 }
 it.each(['owner','admin','master'])('%s: прошлые 11–13 свободны; два часа из двух услуг, публичные future-only',async role=>{
  const token=await jwt(role);
  const staff=await call('/staff-slots'+query(),token);
  expect(staff.status).toBe(200);
  expect(staff.body.items).toContainEqual({starts_at:'2026-12-09T08:00:00.000Z',ends_at:'2026-12-09T10:00:00.000Z'});
  expect(staff.body.meta.total_duration_minutes).toBe(120);
  const publicSlots=await call('/slots'+query()+'&includePast=true&allowPast=true&role=owner',token);
  expect(publicSlots.status).toBe(200);expect(publicSlots.body.items).toEqual([]);
 });
 it.each(['admin','master'])('%s без backdate: slots future-only, create 403, ноль записей/клиентов/финансов/outbox',async role=>{
  const token=await jwt(role,{'bookings.view':true,'bookings.add':true,'bookings.edit':true});
  const before=await counts();
  expect((await call('/staff-slots'+query(),token)).body.items).toEqual([]);
  const denied=await call('/',token,{...body(),client_id:undefined,client_phone:'+79990009992',client_name:'Нельзя создавать',includePast:true,allowPast:true,permissions:grant,role:'owner'});
  expect(denied.status).toBe(403);expect(denied.body.code).toBe('BACKDATE_PERMISSION_REQUIRED');
  expect(await counts()).toEqual(before);
 });
 it.each(['owner','admin','master'])('%s: create past сохраняет фактические starts/ends/TZ без напоминаний и начислений',async role=>{
  const created=await call('/',await jwt(role),body());expect(created.status).toBe(201);
  const row=(await pool.query('SELECT starts_at,ends_at,city,status,paid_at FROM bookings.bookings WHERE id=$1',[created.body.id])).rows[0];
  expect(row.starts_at.toISOString()).toBe('2026-12-09T08:00:00.000Z');expect(row.ends_at.toISOString()).toBe('2026-12-09T10:00:00.000Z');expect(row.city).toBe('Москва');expect(row.status).toBe('confirmed');expect(row.paid_at).toBeNull();
  const n=await counts();expect(n['bookings.notification_outbox']).toBe(0);expect(n['salary.accruals']).toBe(0);expect(n['bookings.booking_payments']).toBe(0);
  await new Promise(resolve=>setImmediate(resolve));expect(notifyMasterNewBooking).not.toHaveBeenCalled();
 });
 it('backdate без add/edit create запрещён, даже с view и edit',async()=>{
  const before=await counts();expect((await call('/',await jwt('admin',{'bookings.view':true,'bookings.edit':true,'bookings.backdate':true}),body())).status).toBe(403);expect(await counts()).toEqual(before);
 });
 it.each(['client','unknown'])('%s с grants остаётся запрещённым',async role=>{
  const before=await counts();expect((await call('/',await jwt(role),body())).status).toBe(403);expect((await call('/staff-slots'+query(),await jwt(role))).status).toBe(403);expect(await counts()).toEqual(before);
 });
 it('тенант из JWT, чужой query и signed другой company не раскрывают данные',async()=>{
  expect((await call('/staff-slots'+query().replace(company,foreign),await jwt('owner'))).status).toBe(403);
  const another=await jwt('owner',grant,{company_id:foreign});
  expect((await call('/staff-slots'+query().replace(company,foreign),another)).body.code).toBe('INVALID_SERVICES');
  const before=await counts();expect((await call('/',another,body())).status).toBe(404);expect(await counts()).toEqual(before);
 });
 it('expired/wrong type/forged role подпись не дают доступ',async()=>{
  for(const token of [await jwt('owner',grant,{exp:1}),await jwt('owner',grant,{type:'refresh'}),await jwt('owner',grant,{},'incorrect_secret_0000000000000000000000')]) {
   expect((await call('/staff-slots'+query(),token)).status).toBe(401);expect((await call('/',token,body())).status).toBe(401);
  }
 });
 it('public create остаётся PAST_TIME даже с owner Bearer и флагами',async()=>{
  const before=await counts();const r=await call('/public/create',await jwt('owner'),{...body(),company_id:company,client_phone:'+79990009993',client_name:'Локальный тест',pd_consent:true,includePast:true,allowPast:true});
  expect(r.status).toBe(400);expect(r.body.code).toBe('PAST_TIME');expect(await counts()).toEqual(before);
 });
 it('право не делает неверный город, dayoff или время вне смены рабочими',async()=>{
  for(const changes of [{city:'Каспийск'},{starts_at:'2026-12-09T06:00:00Z'},{starts_at:'2026-12-09T16:30:00Z'}])expect((await call('/',await jwt(),{...body(),...changes})).body.code).toBe('OUTSIDE_SCHEDULE');
  await pool.query(`UPDATE salons.master_schedules SET is_day_off=true,start_time=NULL,end_time=NULL WHERE company_id=$1`,[company]);
  expect((await call('/',await jwt(),body())).body.code).toBe('OUTSIDE_SCHEDULE');
 });
 it('timeblocks и overlap всё ещё блокируют past, занятые старты исчезают',async()=>{
  const block=randomUUID();await pool.query(`INSERT INTO bookings.time_blocks(id,company_id,master_id,starts_at,ends_at,city) VALUES($1,$2,$3,'2026-12-09T08:00Z','2026-12-09T10:00Z','Москва')`,[block,company,master]);
  expect((await call('/',await jwt(),body())).body.code).toBe('TIME_BLOCKED');
  await pool.query('DELETE FROM bookings.time_blocks WHERE id=$1',[block]);
  expect((await call('/',await jwt(),body())).status).toBe(201);
  expect((await call('/',await jwt(),body())).body.code).toBe('SLOT_TAKEN');
  expect((await call('/staff-slots'+query(),await jwt())).body.items.some((s:any)=>s.starts_at==='2026-12-09T08:00:00.000Z')).toBe(false);
 });
 it('PATCH не получает backdate: заметка сохранена, перенос в прошлое PAST_TIME',async()=>{
  const created=await call('/',await jwt(),body());expect(created.status).toBe(201);
  expect((await call('/'+created.body.id,await jwt(),{notes:'Уточнение'},'PATCH')).status).toBe(200);
  const moved=await call('/'+created.body.id,await jwt(),{starts_at:'2026-12-09T10:00:00Z'},'PATCH');expect(moved.status).toBe(400);expect(moved.body.code).toBe('PAST_TIME');
 });
 it('future create без backdate остаётся разрешённым',async()=>{
  const r=await call('/',await jwt('admin',{'bookings.view':true,'bookings.add':true}),{...body(),starts_at:'2099-01-05T08:00:00Z'});expect(r.status).toBe(201);
 });
 it.skipIf(!process.env.BACKDATE_TEST_BUILT_UI).each([320,393,768,1280])('built journal → настоящий JWT/auth mount → PostgreSQL, ширина %i',async width=>{
  const { chromium }=await import(process.env.SAMAYA_PLAYWRIGHT_PATH || 'playwright');
  const browser=await chromium.launch({channel:'chrome',headless:true});
  const dist=new URL('../../../frontend/dist/',import.meta.url);
  try {
   for(const allowed of [false,true]) {
    const permissions={...grant,'bookings.backdate':allowed};
    const token=await jwt('admin',permissions);
    const page=await browser.newPage({viewport:{width,height:852},timezoneId:'America/New_York',hasTouch:true,isMobile:width<768});
    const errors:string[]=[], writes:string[]=[];
    page.on('pageerror',(e:any)=>errors.push(e.message));
    page.on('dialog',(dialog:any)=>{errors.push('native '+dialog.type());void dialog.dismiss();});
    await page.route('**/*',async(route:any)=>{
     const request=route.request(), u=new URL(request.url());
     if(u.hostname!=='samaya.test')return route.abort();
     if(u.pathname.startsWith('/api/bookings')) {
      if(request.method()!=='GET')writes.push(u.pathname);
      // Не fixture-ответ: вся сеть записей проходит настоящий production app.
      const response=await route.fetch({url:new URL(url).origin+u.pathname+u.search});
      return route.fulfill({response});
     }
     if(u.pathname.startsWith('/api/')) {
      const date=u.searchParams.get('from')||'2026-12-09';
      const client={id:clientId,full_name:'backdate-local-test',phone:'+79990009991',balance:0,bonus_balance:0};
      const data=u.pathname==='/api/salons/masters'?{items:[{id:master,display_name:'Врач',position:'Врач',is_active:true,provides_services:true,user_id:user}]}
       :u.pathname==='/api/salons/services'?{items:services.map(id=>({id,name:'Услуга '+id,price:1000,duration_minutes:60,is_active:true}))}
       :u.pathname===`/api/salons/schedule/${master}`?{items:[{work_date:date,start_time:'10:00:00',end_time:'20:00:00',is_day_off:false,city:'Москва'}]}
       :u.pathname==='/api/clients'?{items:[client]}:u.pathname===`/api/clients/${clientId}`?client:{items:[]};
      return route.fulfill({json:data});
     }
     const asset=u.pathname==='/'?'index.html':u.pathname.slice(1);
     if(asset.includes('..'))return route.abort();
     try {return route.fulfill({body:await readFile(new URL(asset,dist)),contentType:asset.endsWith('.js')?'text/javascript':asset.endsWith('.css')?'text/css':'text/html'});}
     catch {return route.fulfill({status:404,body:''});}
    });
    await page.addInitScript(({token,user}:any)=>{
     const RealDate=Date, now=RealDate.parse('2026-12-09T15:30:00Z');
     // Только часы браузера: JWT и БД не подменены.
     (window as any).Date=class extends RealDate {constructor(...args:any[]){super(...(args.length?args:[now]) as [any]);}static now(){return now;}};
     localStorage.setItem('access_token',token);localStorage.setItem('user',JSON.stringify({id:user,role:'admin',full_name:'Локальный тест'}));
    },{token,user});
    try {
     await page.goto('http://samaya.test/#journal');
     await page.waitForFunction(()=>document.querySelector('.cal-master-col'));
     await page.locator('#journalDate').evaluate((el:any)=>{el.value='2026-12-09';el.dispatchEvent(new Event('change',{bubbles:true}));});
     await page.locator('#journalCity').selectOption('Москва');
     await page.locator('.cal-master-col').tap({position:{x:40,y:121}});
     await page.locator('#slotPopoverAdd').tap();await page.locator('#bCity').selectOption('Москва');
     await page.locator('.bk-combo-trigger').first().tap();await page.locator(`.bk-combo-opt[data-service-id="${services[0]}"]`).tap();
     await page.locator('#bSvcAddInline').tap();
     await page.locator('.bk-combo-trigger').nth(1).tap();
     const slotsResponse=page.waitForResponse((r:any)=>/\/bookings\/(?:staff-)?slots$/.test(new URL(r.url()).pathname)
      && new URL(r.url()).searchParams.get('service_ids')?.split(',').length===2);
     await page.locator(`.bk-combo-opt[data-service-id="${services[1]}"]`).tap();
     const available=await slotsResponse;expect(available.status()).toBe(200);
     expect((await available.json()).meta.total_duration_minutes).toBe(120);
     await page.waitForFunction((allowed:boolean)=>{
      const message=document.querySelector('#bSlots')?.textContent||'';
      return allowed?message.includes('2ч'):message.includes('время уже прошло');
     },allowed);
     expect(await page.locator('#bTime').inputValue()).toBe(allowed?'11:00':'');
     expect(await page.locator('#addBookingSubmit').isDisabled()).toBe(!allowed);
     if(process.env.SAMAYA_BACKDATE_SCREENSHOTS){
      await mkdir(process.env.SAMAYA_BACKDATE_SCREENSHOTS,{recursive:true});
      await page.screenshot({path:`${process.env.SAMAYA_BACKDATE_SCREENSHOTS}/real-pg-${width}-${allowed}.png`});
     }
     if(!allowed) {
      expect(await page.locator('#bSlots').innerText()).toMatch(/время уже прошло.*право/);
      const before=await counts();await page.locator('#addBookingForm').dispatchEvent('submit');await page.waitForTimeout(80);
      expect(writes).toEqual([]);expect(await counts()).toEqual(before);
      await page.locator('#bDate').fill('2099-01-05');await page.locator('#bDate').dispatchEvent('change');
      await page.waitForFunction(()=>!!document.querySelector('#bTime option[value="11:00"]'));
      await page.locator('#bTime').selectOption('11:00');expect(await page.locator('#addBookingSubmit').isDisabled()).toBe(false);
     } else {
      await page.locator('#bClientSearch').fill('backdate');await page.locator('.client-suggest-item').first().tap();
      const response=page.waitForResponse((r:any)=>new URL(r.url()).pathname==='/api/bookings'&&r.request().method()==='POST');
      await page.locator('#addBookingSubmit').tap();const saved=await response;
      expect(saved.status(),await saved.text()).toBe(201);
      const booking=await saved.json();
      const row=(await pool.query('SELECT starts_at,ends_at,client_id FROM bookings.bookings WHERE company_id=$1 AND id=$2',[company,booking.id])).rows[0];
      expect(row.starts_at.toISOString()).toBe('2026-12-09T08:00:00.000Z');expect(row.ends_at.toISOString()).toBe('2026-12-09T10:00:00.000Z');expect(row.client_id).toBe(clientId);
      expect((await counts())['bookings.bookings']).toBe(1);
      console.log(JSON.stringify({width,realJWT:true,realProductionMount:true,realPGReadback:true,twoServices60:true,starts_at:row.starts_at.toISOString(),ends_at:row.ends_at.toISOString()}));
     }
     expect(errors).toEqual([]);
    } finally {await page.unrouteAll({behavior:'wait'});await page.close();}
   }
  } finally {await browser.close();}
 },60_000);
});
