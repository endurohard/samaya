// Собранный UI; сетевые fixtures локальны. Серверный JWT/PG проверяется отдельно.
import assert from 'node:assert/strict';
import { readFile, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
const require=createRequire(import.meta.url);
const { PERMISSION_MODULES, roleDefaults }=require('../../user-service/dist/permissions.js');
const { chromium }=await import(process.env.SAMAYA_PLAYWRIGHT_PATH || 'playwright');
const browser=await chromium.launch({channel:'chrome',headless:true});
const dist=new URL('../dist/',import.meta.url).pathname;
const shots=process.env.SAMAYA_BACKDATE_SCREENSHOTS;
const services=['s1','s2'].map((id,i)=>({id,name:'Процедура '+(i+1),duration_minutes:60,price:1000,is_active:true}));
try {
 for(const width of (process.env.SAMAYA_BACKDATE_WIDTHS||'320,393,768,1280').split(',').map(Number)) {
  const page=await browser.newPage({viewport:{width,height:852},timezoneId:'America/New_York',hasTouch:true,isMobile:width<768});
  const errors=[],writes=[],slots=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('dialog',d=>{errors.push('native '+d.type());void d.dismiss();});
  let granted=false;
  const staff={id:'u2',role:'admin',full_name:'Тестовый сотрудник',is_active:true,permissions:{...roleDefaults('admin'),'bookings.backdate':false}};
  await page.route('**/*',async route=>{
   const req=route.request(),u=new URL(req.url());
   if(u.hostname!=='samaya.test')return route.abort();
   if(u.pathname.startsWith('/api/')) {
    if(req.method()!=='GET') {
     const body=req.postDataJSON();writes.push({path:u.pathname,body});
     if(u.pathname==='/api/auth/users/u2'){staff.permissions=body.permissions;return route.fulfill({json:staff});}
     return route.fulfill({status:201,json:{id:'b1'}});
    }
    if(/\/bookings\/(staff-slots|slots)$/.test(u.pathname))slots.push(u.pathname);
    const date=u.searchParams.get('date')||'2026-12-09';
    const data=u.pathname==='/api/auth/permissions-catalog'?{modules:PERMISSION_MODULES,role_defaults:Object.fromEntries(['owner','admin','master','client'].map(role=>[role,roleDefaults(role)]))}
     :u.pathname==='/api/auth/users'?{items:[staff]}
     :u.pathname==='/api/salons/masters/m1'?{id:'m1',display_name:'Врач',first_name:'Врач',position:'Врач',is_active:true,provides_services:true,user_id:'u2'}
     :u.pathname==='/api/salons/masters'?{items:[{id:'m1',display_name:'Врач',position:'Врач',is_active:true,provides_services:true,user_id:'u2'}]}
     :u.pathname==='/api/salons/services'?{items:services}
     :u.pathname==='/api/salons/schedule/m1'?{items:[{work_date:date,is_day_off:false,start_time:'10:00:00',end_time:'20:00:00',city:'Москва'}]}
     :/\/bookings\/(staff-slots|slots)$/.test(u.pathname)?{items:(granted&&u.pathname.endsWith('/staff-slots')?['08:00','16:00']:['16:00']).map(time=>({starts_at:`${date}T${time}:00Z`})),meta:{timezone:'Europe/Moscow'}}:{items:[]};
    return route.fulfill({json:data});
   }
   const file=u.pathname==='/'?'index.html':u.pathname.slice(1);
   try{await route.fulfill({body:await readFile(dist+file),contentType:file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':'text/html'});}catch{await route.fulfill({status:404,body:''});}
  });
  await page.addInitScript(()=>{
   const RealDate=Date;const now=RealDate.parse('2026-12-09T15:30:00Z');
   window.Date=class extends RealDate {constructor(...args){super(...(args.length?args:[now]));}static now(){return now;}};
   if(!localStorage.getItem('access_token'))localStorage.setItem('access_token','e30.'+btoa(JSON.stringify({role:'owner',company_id:'c1',exp:4102444800}))+'.test');
   localStorage.setItem('user',JSON.stringify({id:'u1',role:'owner',full_name:'Тест'}));
  });
  try {
   await page.goto('http://samaya.test/#settings');
   await page.locator('[data-set-tab="access"]').click();
   await page.locator('[data-access-edit="u2"]').click();
   const checkbox=page.locator('#accessPermGroups [data-key="bookings.backdate"]');
   assert.equal(await checkbox.isChecked(),false,'Admin по умолчанию не получает право');
   assert.match(await checkbox.locator('..').innerText(),/Добавлять записи задним числом/);
   await checkbox.check();await page.locator('#accessModalSave').click();
   await page.locator('#accessModalBackdrop').waitFor({state:'hidden'});
   assert.equal(writes.at(-1).body.permissions['bookings.backdate'],true);
   await page.locator('[data-access-edit="u2"]').click();
   assert.equal(await checkbox.isChecked(),true,'readback после сохранения');
   await checkbox.uncheck();await page.locator('#accessModalSave').click();
   await page.locator('#accessModalBackdrop').waitFor({state:'hidden'});
   assert.equal(writes.at(-1).body.permissions['bookings.backdate'],false);
   await page.goto('http://samaya.test/#masters');
   await page.locator('#mastersList [data-master-id="m1"]').click();
   await page.locator('[data-mc-tab="access"]').click();
   const employeeCheck=page.locator('#mcAccessContent [data-key="bookings.backdate"]');
   assert.equal(await employeeCheck.isChecked(),false);
   assert.match(await page.locator('#mcAccessContent').innerText(),/обновлении токена/);
   await employeeCheck.check();await page.locator('#mcAccessSave').click();
   await page.waitForTimeout(80);
   assert.equal(writes.at(-1).body.permissions['bookings.backdate'],true,'Карточка сотрудника тоже сохраняет отдельный флаг');
   await page.locator('[data-mc-tab="profile"]').click();await page.locator('[data-mc-tab="access"]').click();
   assert.equal(await employeeCheck.isChecked(),true,'readback карточки сотрудника');
   await employeeCheck.uncheck();await page.locator('#mcAccessSave').click();await page.waitForTimeout(80);
   assert.equal(writes.at(-1).body.permissions['bookings.backdate'],false);
   await page.locator('#mcClose').click();
   // Обновление JWT — отдельный вход; смена флага не переписывает старый токен.
   for(const grant of [false,true]) {
    granted=grant;
    await page.evaluate(grant=>{localStorage.setItem('access_token','e30.'+btoa(JSON.stringify({role:'admin',company_id:'c1',permissions:{'bookings.view':true,'bookings.add':true,'bookings.backdate':grant},exp:4102444800}))+'.test');},grant);
    await page.goto('http://samaya.test/#journal');await page.reload();
    await page.waitForFunction(()=>document.querySelector('.cal-master-col'));
    await page.locator('#journalDate').evaluate(el=>{el.value='2026-12-09';el.dispatchEvent(new Event('change',{bubbles:true}));});
    await page.locator('#journalCity').selectOption('Москва');
    await page.locator('.cal-master-col').tap({position:{x:40,y:121}});
    await page.locator('#slotPopoverAdd').tap();
    await page.locator('#bCity').selectOption('Москва');
    await page.locator('.bk-combo-trigger').first().tap();await page.locator('.bk-combo-opt[data-service-id="s1"]').tap();
    await page.waitForTimeout(100);
    assert.equal(slots.at(-1),grant?'/api/bookings/staff-slots':'/api/bookings/slots');
    assert.equal(await page.locator('#bTime').inputValue(),grant?'11:00':'','Не сдвигать выбранные 11:00');
    assert.equal(await page.locator('#addBookingSubmit').isDisabled(),!grant);
    if(!grant){assert.match(await page.locator('#bSlots').innerText(),/прошло.*право|прошедш.*право/i);assert.doesNotMatch(await page.locator('#bSlots').innerText(),/занято или вне/);}
    assert.equal(await page.locator('#bTime option[value="19:00"]').count(),1,'Будущее остаётся доступным');
    if(shots){await mkdir(shots,{recursive:true});await page.screenshot({path:`${shots}/backdate-${width}-${grant}.png`});}
    if(grant){
     await page.locator('#bPhone').fill('+79990009991');await page.locator('#bFirstName').fill('Локальный тест');
     const sent=page.waitForRequest(r=>new URL(r.url()).pathname==='/api/bookings'&&r.method()==='POST');
     await page.locator('#addBookingSubmit').tap();
     assert.equal((await sent).postDataJSON().starts_at,'2026-12-09T11:00:00+03:00');
    } else {
     const before=writes.length;
     await page.locator('#addBookingForm').dispatchEvent('submit');await page.waitForTimeout(50);
     assert.equal(writes.length,before,'Без разрешения нельзя отправить прошлый старт');
     await page.locator('#bTime').selectOption('19:00');assert.equal(await page.locator('#addBookingSubmit').isDisabled(),false);
    }
   }
   assert.deepEqual(errors,[]);console.log(JSON.stringify({width,checkboxReadback:true,grantRetroCreate:true,deniedHonest:true,futureUnchanged:true}));
  } finally {await page.close();}
 }
} finally {await browser.close();}
