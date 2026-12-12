// Собранная форма и реальные обработчики; сеть целиком изолирована фикстурами.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const {chromium}=await import(process.env.SAMAYA_PLAYWRIGHT_PATH || 'playwright');
const browser=await chromium.launch({channel:'chrome',headless:true});
const dist=new URL('../dist/',import.meta.url).pathname;
const client={id:'client-a',full_name:'Тестовая Клиентка',phone:'79990000001'};
const clientB={id:'client-b',full_name:'Другой Клиент',phone:'79990000002'};
const account={id:'cash-a',name:'Тестовая касса',type:'cash',is_active:true};
const service={id:'s1',name:'Процедура',duration_minutes:60,price:1000,is_active:true};
const cases=[...(process.env.SAMAYA_MONEY_STATUSES||'pending,confirmed,completed,canceled,no_show').split(',').map(status=>({status,scenario:'plain'})),
 ...(!process.env.SAMAYA_MONEY_STATUSES?['await-save','reject-save','refund-no','refund-yes','missing-master','missing-time','missing-phone','missing-service','manual-edit','race-card'].map(scenario=>({scenario,status:scenario.startsWith('refund')?'completed':'pending'})):[]),
 ...['canceled','no_show'].flatMap(status=>['accounts-card','accounts-reopen','accounts-ab','accounts-ba'].map(scenario=>({status,scenario}))),
 ...['accounts-clear','accounts-new-close'].map(scenario=>({status:'pending',scenario}))];
try {
 for(const width of (process.env.SAMAYA_MONEY_WIDTHS||'393,1280').split(',').map(Number))for(const {status,scenario} of cases.filter(c=>!process.env.SAMAYA_MONEY_SCENARIOS||process.env.SAMAYA_MONEY_SCENARIOS.split(',').includes(c.scenario))) {
  const page=await browser.newPage({viewport:{width,height:852},timezoneId:'Europe/Moscow',hasTouch:true,isMobile:width<768});
  const writes=[],errors=[];
  const accountRace=scenario.startsWith('accounts-'), accountsPending=[];
  let releaseSave=null;
  const booking={id:'booking-a',client_id:client.id,client_phone:client.phone,client_name:client.full_name,master_id:'m1',city:'Каспийск',status,paid_total:status==='completed'?1000:0,starts_at:'2026-12-10T09:00:00Z',ends_at:'2026-12-10T10:00:00Z',total_price:1000,services:[{service_id:'s1',service_name:service.name,price:1000,duration_minutes:60}]};
  const bookingB={...booking,id:'booking-b',client_id:'client-b',client_name:'Другой Клиент',client_phone:'79990000002',starts_at:'2026-12-10T11:00:00Z',ends_at:'2026-12-10T12:00:00Z'};
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',async route=>{
   const req=route.request(),u=new URL(req.url());
   if(u.hostname!=='samaya.test')return route.abort();
   if(u.pathname.startsWith('/api/')){
    if(req.method()!=='GET'){
     if(u.pathname.startsWith('/api/auth/'))return route.fulfill({status:401,json:{error:'fixture auth probe'}});
     const body=req.postDataJSON();writes.push({path:u.pathname,body,method:req.method()});
     if(u.pathname.endsWith('/balance/topup'))return route.fulfill({json:{balance:body.amount}});
     if(scenario==='reject-save')return route.fulfill({status:422,json:{error:'fixture denied'}});
     if(scenario.startsWith('refund')&&!body.refund_to_balance)return route.fulfill({status:409,json:{code:'PAID_NEEDS_REFUND'}});
     if(['await-save','race-card'].includes(scenario)&&writes.length===1){
      await new Promise(resolve=>{releaseSave=resolve;});
     }
     if(body.price_overrides?.s1!==undefined){booking.services[0].price=body.price_overrides.s1;booking.total_price=body.price_overrides.s1;}
     return route.fulfill({json:booking});
    }
    if(u.pathname==='/api/finance/accounts'&&accountRace){
     const index=accountsPending.length;
     await new Promise(resolve=>accountsPending.push(resolve));
     return route.fulfill({json:{items:[{...account,id:'cash-'+index,name:'Счёт запроса '+index}]}});
    }
    const data=u.pathname==='/api/finance/accounts'?{items:[account]}
     :u.pathname==='/api/salons/masters'?{items:[{id:'m1',display_name:'Врач',position:'Врач',is_active:true,provides_services:true}]}
     :u.pathname==='/api/salons/services'?{items:[service]}
     :u.pathname==='/api/bookings'?{items:[booking,...(scenario==='race-card'?[bookingB]:[]),...(accountRace?[bookingB]:[])]}
     :['/api/bookings/slots','/api/bookings/staff-slots'].includes(u.pathname)?{items:[{starts_at:'2026-12-10T09:00:00Z'}],meta:{timezone:'Europe/Moscow'}}
     :u.pathname==='/api/clients'?{items:[client]}
     :u.pathname==='/api/clients/client-a'?{...client,balance:0,bonus_balance:0}
     :u.pathname==='/api/clients/client-b'?{...clientB,balance:0,bonus_balance:0}:{items:[]};
    return route.fulfill({json:data});
   }
   const file=u.pathname==='/'?'index.html':u.pathname.slice(1);
   try{await route.fulfill({body:await readFile(dist+file),contentType:file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':'text/html'});}catch{await route.fulfill({status:404,body:''});}
  });
  await page.addInitScript(closed=>{
   localStorage.setItem('access_token','e30.'+btoa(JSON.stringify({role:'owner',company_id:'company1',exp:4102444800}))+'.test');
   localStorage.setItem('user',JSON.stringify({id:'u1',role:'owner',full_name:'Тест'}));
   if(closed)localStorage.setItem('journalMode','list');
  },['canceled','no_show'].includes(status));
  try{
   await page.goto('http://samaya.test/#journal');
   if(['canceled','no_show'].includes(status))await page.locator('#filterStatus').waitFor({state:'visible'});
   else await page.waitForFunction(()=>document.querySelector('.cal-master-col'));
   await page.locator('#journalDate').evaluate(el=>{el.value='2026-12-10';el.dispatchEvent(new Event('change',{bubbles:true}));});
   await page.locator('#journalCity').selectOption('Каспийск');
   if(['canceled','no_show'].includes(status)){
    await page.locator('#filterStatus').selectOption(status);
    await page.locator('#journalList [data-booking-id="booking-a"]').tap();
   }else await page.locator('.cal-booking[data-id="booking-a"]').tap();
   await page.waitForFunction(()=>document.querySelector('#bPhone')?.value==='79990000001');
   await page.waitForTimeout(100);
   const before=await page.locator('#addBookingForm').evaluate(form=>({fields:['bMaster','bDate','bTime','bPhone'].map(id=>{const el=document.getElementById(id);return {id,value:el.value,disabled:el.disabled,form:el.form?.id};}),data:Object.fromEntries(new FormData(form))}));
   assert.ok(before.fields.every(f=>f.value),'Все обязательные поля действительно заполнены');
   assert.equal(await page.locator('#bClientSelected').isVisible(),true);
   if(['canceled','no_show'].includes(status))assert.ok(before.fields.every(f=>f.disabled),'Штатный read-only не снят');
   if(scenario==='manual-edit'){
    await page.locator('#bClientSearch').fill('');
    await page.locator('#bPhone').fill('79991112233');
    await page.locator('#bLastName').fill('Новая');
    await page.locator('#bFirstName').fill('Клиентка');
    assert.equal(await page.locator('#bFootTopup').isVisible(),false,'Ручной клиент ещё не выбран для пополнения');
    await page.locator('#addBookingSubmit').tap();
    await page.locator('#addBookingBlock').waitFor({state:'hidden'});
    assert.equal(writes.length,1);assert.equal(writes[0].path,'/api/bookings/booking-a');
    assert.equal(writes[0].body.client_phone,'79991112233');assert.equal(writes[0].body.client_name,'Новая Клиентка');
    assert.deepEqual(errors,[]);
    console.log(JSON.stringify({width,status,scenario,writes:writes.length,passed:true}));
    continue;
   }
   if(scenario.startsWith('missing-')){
    const id={'missing-master':'bMaster','missing-time':'bTime','missing-phone':'bPhone'}[scenario];
    if(id)await page.locator('#'+id).evaluate(el=>{el.value='';});
    else await page.locator('.bk-svc-del').tap();
   }
   const delayed=['await-save','race-card'].includes(scenario);
   if(accountRace){
    if(['accounts-clear','accounts-new-close'].includes(scenario)){
     await page.locator('#addBookingClose').tap();
     await page.locator('.cal-master-col').tap({position:{x:40,y:61}});
     await page.locator('#slotPopoverAdd').tap();
     await page.locator('#bClientSearch').fill('Тестовая');
     await page.locator('.client-suggest-item').filter({hasText:client.full_name}).tap();
    }
    const waitAccounts=async n=>{for(let i=0;i<100&&accountsPending.length<n;i++)await page.waitForTimeout(10);assert.equal(accountsPending.length,n,'GET accounts действительно задержан');};
    const release=async i=>{
     const received=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/finance/accounts');
     accountsPending[i]();await received;await page.waitForTimeout(80);
    };
    await page.locator("#bFootTopup").tap();await waitAccounts(1);
    assert.equal(await page.locator('#bkTopupModal').isVisible(),false);
    if(scenario==='accounts-clear')await page.locator('#bClientSearch').fill('');
    else {
     await page.locator('#addBookingClose').tap();
     if(scenario!=='accounts-new-close'){
      const target=scenario==='accounts-reopen'?'booking-a':'booking-b';
      await page.locator('#journalList [data-booking-id="'+target+'"]').tap();
      await page.waitForFunction(phone=>document.querySelector('#bPhone')?.value===phone,target==='booking-a'?client.phone:clientB.phone);
     }
    }
    if(['accounts-card','accounts-reopen','accounts-clear','accounts-new-close'].includes(scenario)){
     await release(0);
     assert.equal(await page.locator('#bkTopupModal').isVisible(),false,'Старое пополнение не открывается после смены lifecycle/клиента');
    }else{
     await page.locator("#bFootTopup").tap();await waitAccounts(2);
     if(scenario==='accounts-ab'){
      await release(0);
      assert.equal(await page.locator('#bkTopupModal').isVisible(),false,'A не открывается, пока актуальное B ждёт счета');
      await release(1);
     }else await release(1);
     await page.locator('#bkTopupModal').waitFor({state:'visible'});
     await page.locator('#bkTopupAmount').fill('2345');
     await page.locator('#bkTopupNote').fill('Новая редакция B');
     await page.locator('#bkTopupAccount').selectOption('cash-1');
     if(scenario==='accounts-ba')await release(0);
     assert.match(await page.locator('#bkTopupClient').textContent(),/Другой Клиент/);
     assert.equal(await page.locator('#bkTopupAmount').inputValue(),'2345');
     assert.equal(await page.locator('#bkTopupNote').inputValue(),'Новая редакция B');
     assert.equal(await page.locator('#bkTopupAccount').inputValue(),'cash-1','Поздний A не заменяет счета/выбор B');
     await page.locator('#bkTopupCancel').tap();
     assert.equal(await page.locator('#addBookingForm').isVisible(),true);
    }
    assert.deepEqual(writes,[],'Гонки GET не отправляют денежных операций или PATCH');
    assert.deepEqual(errors,[]);
    console.log(JSON.stringify({width,status,scenario,passed:true}));continue;
   }
   if(delayed){
    await page.locator('.bk-svc-price').fill('1200');
    await page.locator('#bNotes').focus();
    for(let i=0;i<100&&!releaseSave;i++)await page.waitForTimeout(10);
    assert.ok(releaseSave,'Автосохранение изменения цены действительно отправлено');
   }
   await page.locator('#bFootTopup').tap();
   if(delayed){
    assert.equal(await page.locator('#bkTopupModal').isVisible(),false,'Пополнение ждёт завершения сохранения суммы');
    if(scenario==='race-card'){
     await page.locator('#addBookingClose').tap();
     await page.locator('.cal-booking[data-id="booking-b"]').tap();
     await page.waitForFunction(()=>document.querySelector('#bPhone')?.value==='79990000002');
    }
    releaseSave();
   }
   if(scenario.startsWith('refund')){
    await page.locator('.inline-confirm').waitFor({state:'visible'});
    assert.equal(await page.locator('#bkTopupModal').isVisible(),false);
    assert.equal(writes.length,1);
    assert.equal(writes[0].body.refund_to_balance,undefined,'Возврат не разрешается автоматически');
    await page.locator(scenario==='refund-yes'?'.inline-confirm .ic-ok':'.inline-confirm .ic-no').tap();
   }
   const blocked=scenario.startsWith('missing-')||['reject-save','refund-no','race-card'].includes(scenario);
   if(!blocked)await page.waitForFunction(()=>document.querySelector('#bkTopupModal')?.hidden===false || [...document.querySelectorAll('.toast')].some(el=>el.textContent.includes('Сумма не сохранена:')));
   else if(scenario!=='race-card')await page.locator('.toast').filter({hasText:'Сумма не сохранена:'}).waitFor();
   await page.waitForTimeout(120);
   const toast=await page.evaluate(()=>document.querySelector('.toast-stack')?.textContent||'');
   const isOpen=await page.locator('#bkTopupModal').isVisible();
   if(!scenario.startsWith('missing-'))assert.doesNotMatch(toast,/Сумма не сохранена: Заполни сотрудника, время, телефон и хотя бы одну услугу/,'Заполненная запись не выдаёт ложную валидацию при пополнении');
   assert.equal(isOpen,!blocked,'Пополнение открывается только после успешного сохранения редактируемой записи');
   if(['canceled','no_show'].includes(status)||scenario.startsWith('missing-'))assert.deepEqual(writes,[],'Закрытая/невалидная запись не вызывает побочных записей');
   if(scenario.startsWith('missing-'))assert.match(toast,/Сумма не сохранена:/);
   if(scenario==='await-save'){
    assert.equal(await page.locator('#bkTopupAmount').inputValue(),'1200');
    assert.equal(writes.length,2,'И автосохранение, и кнопка проходят через очередь');
    assert.ok(writes.every(w=>w.body.price_overrides.s1===1200));
   }
   if(scenario==='refund-yes'){assert.equal(writes.length,2);assert.equal(writes[1].body.refund_to_balance,true);}
   if(scenario==='refund-no')assert.equal(writes.length,1);
   if(scenario==='race-card'){assert.equal(writes.length,1);assert.equal(writes[0].path,'/api/bookings/booking-a');assert.equal(await page.locator('#bPhone').inputValue(),'79990000002');}
   if(scenario==='plain'){
    const prior=writes.length;
    await page.locator('#bkTopupAccount').selectOption(account.id);
    await page.locator('#bkTopupSubmit').tap();
    await page.locator('#bkTopupModal').waitFor({state:'hidden'});
    assert.equal(writes.length,prior+1);
    const topups=writes.filter(w=>w.path.includes('/balance/topup'));
    assert.deepEqual(topups,[{path:'/api/clients/client-a/balance/topup',body:{amount:1000,account_id:account.id},method:'POST'}]);
    if(['canceled','no_show'].includes(status))assert.equal(writes.length,1,'Закрытая запись: только topup POST, без PATCH');
   }
   assert.deepEqual(errors,[]);
   console.log(JSON.stringify({width,status,scenario,fields:before.fields,writes:writes.length,topup:isOpen,toast,passed:true}));
  }finally{if(releaseSave)releaseSave();accountsPending.forEach(resolve=>resolve());await page.close();}
 }
}finally{await browser.close();}
