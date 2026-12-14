// Динамический серверный каталог: новый флаг не требует независимого каталога во frontend.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const {chromium}=await import(process.env.SAMAYA_PLAYWRIGHT_PATH || 'playwright');
const browser=await chromium.launch({channel:'chrome',headless:true});
const dist=new URL('../dist/',import.meta.url).pathname;
const modules=[
 {key:'bookings',label:'Записи',actions:[{key:'view',label:'Просмотр'},{key:'edit',label:'Изменение'},{key:'add',label:'Создание'},{key:'backdate',label:'Добавлять записи задним числом'},{key:'accept_payment',label:'Принимать оплату записи'}]},
 {key:'finance',label:'Финансы',actions:[{key:'view',label:'Просмотр'},{key:'manage',label:'Управление'}]},
 {key:'inventory',label:'Склад',actions:[{key:'view',label:'Просмотр'},{key:'manage',label:'Управление'}]},
 {key:'clients',label:'Клиенты',actions:[{key:'view',label:'Просмотр'},{key:'edit',label:'Изменение'}]},
];
const original={'bookings.view':true,'bookings.edit':true,'bookings.add':false,'bookings.backdate':true,'bookings.accept_payment':false,'finance.view':false,'finance.manage':false,'inventory.view':true,'inventory.manage':false,'clients.view':true,'clients.edit':false};
const catalog={modules,role_defaults:Object.fromEntries(['owner','admin','master','client'].map(role=>[role,{...original,'bookings.accept_payment':role==='owner'}]))};
const staff={id:'u2',role:'admin',full_name:'Тестовый сотрудник',is_active:true,permissions:{...original}};
const master={id:'m1',user_id:'u2',display_name:'Врач',first_name:'Врач',position:'Врач',is_active:true,provides_services:true};
const writes=[],errors=[];
const page=await browser.newPage({viewport:{width:1280,height:900}});
page.on('pageerror',e=>errors.push(e.message));
try{
 await page.route('**/*',async route=>{
  const req=route.request(),u=new URL(req.url());
  if(u.hostname!=='samaya.test')return route.abort();
  if(u.pathname.startsWith('/api/')){
   if(req.method()!=='GET'){
    if(u.pathname==='/api/auth/users/u2'){
     const body=req.postDataJSON();writes.push({path:u.pathname,body});staff.permissions=body.permissions;staff.role=body.role;return route.fulfill({json:staff});
    }
    if(u.pathname.startsWith('/api/auth/'))return route.fulfill({status:401,json:{error:'fixture auth probe'}});
    throw new Error('Неожиданная запись '+req.method()+' '+u.pathname);
   }
   const data=u.pathname==='/api/auth/permissions-catalog'?catalog:u.pathname==='/api/auth/users'?{items:[staff]}:u.pathname==='/api/salons/masters'?{items:[master]}:u.pathname==='/api/salons/masters/m1'?master:{items:[]};
   return route.fulfill({json:data});
  }
  const file=u.pathname==='/'?'index.html':u.pathname.slice(1);
  try{await route.fulfill({body:await readFile(dist+file),contentType:file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':'text/html'});}catch{await route.fulfill({status:404,body:''});}
 });
 await page.addInitScript(()=>{
  localStorage.setItem('access_token','e30.'+btoa(JSON.stringify({role:'owner',company_id:'company1',exp:4102444800}))+'.test');
  localStorage.setItem('user',JSON.stringify({id:'u1',role:'owner',full_name:'Тест'}));
 });
 await page.goto('http://samaya.test/#settings');
 await page.locator('[data-set-tab="access"]').click();
 await page.locator('[data-access-edit="u2"]').click();
 const check=page.locator('#accessPermGroups [data-key="bookings.accept_payment"]');
 assert.equal(await check.isChecked(),false,'Открытие UI не назначает новое право');
 assert.match(await check.locator('..').innerText(),/Принимать оплату записи/);
 assert.equal(writes.length,0);
 for(const role of ['master','admin']){
  await page.locator('#accessRole').selectOption(role);
  assert.equal(await check.isChecked(),false,'Смена nonowner роли не включает право');
 }
 await check.check();await page.locator('#accessModalSave').click();
 await page.locator('#accessModalBackdrop').waitFor({state:'hidden'});
 assert.deepEqual(writes.at(-1),{path:'/api/auth/users/u2',body:{role:'admin',permissions:{...original,'bookings.accept_payment':true}}},'Сохранён только выбранный бит, а не полный финансовый доступ');
 await page.locator('[data-access-edit="u2"]').click();assert.equal(await check.isChecked(),true);
 await check.uncheck();await page.locator('#accessModalSave').click();
 await page.locator('#accessModalBackdrop').waitFor({state:'hidden'});
 assert.deepEqual(staff.permissions,original);
 await page.goto('http://samaya.test/#masters');
 await page.locator('#mastersList [data-master-id="m1"]').click();
 await page.locator('[data-mc-tab="access"]').click();
 const employeeCheck=page.locator('#mcAccessContent [data-key="bookings.accept_payment"]');
 assert.equal(await employeeCheck.isChecked(),false);
 assert.match(await employeeCheck.locator('..').innerText(),/Принимать оплату записи/);
 for(const role of ['master','admin']){
  await page.locator('#mcAccessRole').selectOption(role);
  assert.equal(await employeeCheck.isChecked(),false);
 }
 await employeeCheck.check();
 let saved=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/auth/users/u2'&&r.request().method()==='PATCH');
 await page.locator('#mcAccessSave').click();await saved;
 assert.deepEqual(writes.at(-1).body,{role:'admin',permissions:{...original,'bookings.accept_payment':true}});
 await page.locator('[data-mc-tab="profile"]').click();await page.locator('[data-mc-tab="access"]').click();
 assert.equal(await employeeCheck.isChecked(),true,'Readback карточки сотрудника');
 await employeeCheck.uncheck();saved=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/auth/users/u2'&&r.request().method()==='PATCH');
 await page.locator('#mcAccessSave').click();await saved;
 assert.deepEqual(staff.permissions,original);assert.equal(writes.length,4);assert.deepEqual(errors,[]);
 console.log(JSON.stringify({dynamicCatalog:true,settingsReadback:true,employeeReadback:true,otherBitsPreserved:true,noAutoGrant:true,passed:true}));
}finally{await browser.close();}
