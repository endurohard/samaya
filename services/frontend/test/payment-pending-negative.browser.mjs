// Собранный production UI; все запросы локальны, без боевых денег и назначения прав.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const {chromium}=await import(process.env.SAMAYA_PLAYWRIGHT_PATH || 'playwright');
const browser=await chromium.launch({channel:'chrome',headless:true});
const dist=process.env.SAMAYA_PAYMENT_DIST||new URL('../dist/',import.meta.url).pathname;
const client={id:'client-a',full_name:'Тестовая Клиентка',phone:'79990000001'};
const service={id:'s1',name:'Процедура',duration_minutes:60,price:1000,is_active:true};
const basePermissions={'bookings.view':true,'bookings.edit':true,'bookings.add':true,'bookings.backdate':true,'clients.view':true,'finance.view':false,'finance.manage':false};
const scenarios=[
 {name:'pending-ab',role:'owner',allowed:true},
 {name:'pending-identity-user',role:'owner',allowed:true},
 {name:'pending-identity-company',role:'owner',allowed:true},
 {name:'pending-unknown',role:'owner',allowed:true},
 {name:'bonus-close',entry:'viewer',role:'owner',allowed:true},
 {name:'save-awaited',role:'owner',allowed:true},
 {name:'complete-close-reopen',role:'owner',allowed:true},
 {name:'limited-viewer',entry:'viewer',role:'master',permissions:{...basePermissions,'bookings.accept_payment':true},allowed:true},
 {name:'denied-viewer',entry:'viewer',role:'admin',permissions:basePermissions,allowed:false},
 {name:'limited-list',entry:'list',role:'admin',permissions:{...basePermissions,'bookings.accept_payment':true},allowed:true},
 {name:'denied-list',entry:'list',role:'admin',permissions:basePermissions,allowed:false},
 {name:'step-close-reopen',role:'owner',allowed:true},
 {name:'save-close-reopen',role:'owner',allowed:true},
 {name:'server-403',role:'admin',permissions:{...basePermissions,'bookings.accept_payment':true},allowed:true},
 {name:'save-rejected',role:'admin',permissions:{...basePermissions,'bookings.accept_payment':true},allowed:true},
 {name:'completed',role:'owner',allowed:false,status:'completed'},
 {name:'revoked-after-open',role:'admin',permissions:{...basePermissions,'bookings.accept_payment':true},allowed:true},
 {name:'no-accept',role:'admin',permissions:basePermissions,allowed:false},
 {name:'owner',role:'owner',allowed:true},
 {name:'full-finance-legacy',role:'admin',permissions:{...basePermissions,'finance.view':true,'finance.manage':true},allowed:true},
 {name:'limited-admin',role:'admin',permissions:{...basePermissions,'bookings.accept_payment':true},allowed:true},
 {name:'limited-master',role:'master',permissions:{...basePermissions,'bookings.accept_payment':true},allowed:true},
 {name:'old-jwt',role:'admin',allowed:false},
 {name:'unknown',role:'auditor',permissions:{...basePermissions,'bookings.accept_payment':true},allowed:false},
 {name:'client',role:'client',permissions:{...basePermissions,'bookings.accept_payment':true,'finance.view':true,'finance.manage':true},allowed:false},
 {name:'read-only',role:'admin',permissions:{...basePermissions,'bookings.edit':false,'bookings.accept_payment':true},allowed:false},
];
try {
 for(const scenario of scenarios.filter(s=>!process.env.SAMAYA_PAYMENT_CASES||process.env.SAMAYA_PAYMENT_CASES.split(',').includes(s.name))) {
  const width=Number(process.env.SAMAYA_PAYMENT_WIDTH||1280);
  const page=await browser.newPage({viewport:{width,height:900},timezoneId:'Europe/Moscow',isMobile:width<768,hasTouch:true});
  const writes=[],errors=[],requests=[];
  let releaseSave,releaseClient,releaseComplete,releaseSecond,releaseBonus,delayClient=false,delayBonus=false;
  const booking={id:'booking-a',client_id:client.id,client_phone:client.phone,client_name:client.full_name,master_id:'m1',city:'Каспийск',status:scenario.status||'pending',paid_total:scenario.status==='completed'?1000:0,starts_at:'2026-12-10T09:00:00Z',ends_at:'2026-12-10T10:00:00Z',total_price:1000,services:[{service_id:'s1',service_name:service.name,price:1000,duration_minutes:60}]};
  page.on('pageerror',e=>errors.push(e.message));
  const bookingB={...booking,id:'booking-b',starts_at:'2026-12-10T10:00:00Z',ends_at:'2026-12-10T11:00:00Z'};
  await page.route('**/*',async route=>{
   const req=route.request(),u=new URL(req.url());
   if(u.hostname!=='samaya.test')return route.abort();
   if(u.pathname.startsWith('/api/')){
    requests.push(u.pathname);
    if(req.method()==='GET'&&u.pathname.startsWith('/api/finance/')&&scenario.role!=='owner'&&scenario.permissions?.['finance.view']!==true)return route.fulfill({status:403,json:{error:'Finance forbidden'}});
    if(req.method()!=='GET'){
     if(u.pathname.startsWith('/api/auth/'))return route.fulfill({status:401,json:{error:'fixture auth probe'}});
     const body=req.postDataJSON();writes.push({path:u.pathname,body,method:req.method()});
     if(scenario.name==='complete-close-reopen'&&u.pathname.endsWith('/complete'))await new Promise(resolve=>{releaseComplete=resolve;});
     if(scenario.name.startsWith('pending-')&&u.pathname.endsWith('/complete')){
      await new Promise(resolve=>{if(u.pathname.includes('booking-b'))releaseSecond=resolve;else releaseComplete=resolve;});
      if(scenario.name==='pending-unknown')return route.abort('failed');
     }
     if(['save-close-reopen','save-awaited'].includes(scenario.name)&&req.method()==='PATCH')await new Promise(resolve=>{releaseSave=resolve;});
     if(body.price_overrides?.s1!==undefined){booking.total_price=body.price_overrides.s1;booking.services[0].price=body.price_overrides.s1;}
     if(scenario.name==='server-403'&&u.pathname.endsWith('/complete'))return route.fulfill({status:403,json:{code:'PAYMENT_PERMISSION_DENIED',required:'bookings.accept_payment',error:'Payment forbidden'}});
     if(scenario.name==='save-rejected')return route.fulfill({status:422,json:{error:'fixture save rejected'}});
     return route.fulfill({json:booking});
    }
    if(delayClient&&u.pathname==='/api/clients/client-a'){
     delayClient=false;await new Promise(resolve=>{releaseClient=resolve;});
    }
    if(delayBonus&&u.pathname==='/api/clients'&&u.searchParams.get('search')===client.phone){
     delayBonus=false;await new Promise(resolve=>{releaseBonus=resolve;});
    }
    const data=u.pathname==='/api/salons/masters'?{items:[{id:'m1',user_id:'u1',display_name:'Врач',position:'Врач',is_active:true,provides_services:true}]}
     :u.pathname==='/api/salons/services'?{items:[service]}
     :u.pathname==='/api/bookings'?{items:scenario.name==='pending-ab'?[booking,bookingB]:[booking]}
     :['/api/bookings/slots','/api/bookings/staff-slots'].includes(u.pathname)?{items:[{starts_at:booking.starts_at}],meta:{timezone:'Europe/Moscow'}}
     :u.pathname==='/api/clients'?{items:[client]}
     :u.pathname==='/api/clients/client-a'?{...client,balance:0,bonus_balance:0}:{items:[]};
    return route.fulfill({json:data});
   }
   const file=u.pathname==='/'?'index.html':u.pathname.slice(1);
   try{await route.fulfill({body:await readFile(dist+file),contentType:file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':'text/html'});}catch{await route.fulfill({status:404,body:''});}
  });
  await page.addInitScript(scenario=>{
   localStorage.setItem('access_token','e30.'+btoa(JSON.stringify({role:scenario.role,permissions:scenario.permissions,company_id:'company1',sub:'u1',exp:4102444800}))+'.test');
   localStorage.setItem('user',JSON.stringify({id:'u1',role:scenario.role,full_name:'Тест'}));
   if(scenario.entry==='list')localStorage.setItem('journalMode','list');
   if(scenario.name==='bonus-close')localStorage.setItem('samaya_bonus_settings_v1',JSON.stringify({accrual_rate:5,max_spend_pct:30}));
   // Вызываем реальные зарегистрированные обработчики, не копии бизнес-логики.
   const handlers=new Map(),add=EventTarget.prototype.addEventListener;
   EventTarget.prototype.addEventListener=function(type,fn,...args){if(this.id)handlers.set(this.id+':'+type,fn);return add.call(this,type,fn,...args);};
   window.callPaymentHandler=async(id,type='click')=>handlers.get(id+':'+type).call(document.getElementById(id),new Event(type,{cancelable:true,bubbles:true}));
  },scenario);
  try{
   await page.goto('http://samaya.test/#journal');
   if(scenario.entry==='list')await page.locator('#filterStatus').waitFor({state:'visible'});
   else await page.waitForFunction(()=>document.querySelector('.cal-master-col'));
   await page.locator('#journalDate').evaluate(el=>{el.value='2026-12-10';el.dispatchEvent(new Event('change',{bubbles:true}));});
   await page.locator('#journalCity').selectOption('Каспийск');
   await page.locator(scenario.entry==='list'?'#journalList [data-booking-id="booking-a"]':'.cal-booking[data-id="booking-a"]').click();
   await page.waitForFunction(()=>document.querySelector('#bPhone')?.value==='79990000001');
   let completeId='bFootComplete';
   if(scenario.name==='limited-master')assert.equal(await page.locator('#bFootTopup').isVisible(),false,'Право оплаты не выдаёт мастеру пополнение счёта');
   if(scenario.entry==='viewer'){
    await page.locator('#bClientSelected .bk-link').click();
    await page.locator('#clientHistoryList .cl-history-item[data-id="booking-a"]').click();
    await page.locator('#bkModal').waitFor({state:'visible'});completeId='bkModalComplete';
   }
   assert.equal(await page.locator('#'+completeId).isVisible(),scenario.allowed,scenario.name+': единая capability всех точек входа');
   const beforePayment=requests.length;
   if(!scenario.allowed){
    await page.evaluate(id=>window.callPaymentHandler(id),completeId);
    assert.deepEqual(writes,[],'Отказ в оплате не запускает даже PATCH цены');
    assert.equal(await page.locator('#saleModal').isVisible(),false);
    await page.locator('#'+completeId).dispatchEvent('click');
    await page.locator('#saleForm').dispatchEvent('submit');
    await page.locator('#payConfirm').dispatchEvent('click');
    await page.waitForTimeout(100);
    assert.deepEqual(writes,[],'Скрытая кнопка, Enter и прямой обработчик не отправляют оплату');
    if(scenario.status!=='completed')assert.match(await page.locator('.toast-stack').innerText(),/нужно право «Принимать оплату записи»/);
    if(scenario.name==='no-accept'){
     await page.locator('.bk-svc-price').fill('1200');
     const saved=page.waitForResponse(r=>r.request().method()==='PATCH');
     await page.locator('#bNotes').focus();await saved;
     assert.equal(writes.length,1,'Отдельное редактирование цены не заблокировано');
    }
   }else{
    if(scenario.name==='bonus-close')delayBonus=true;
    await page.locator('#'+completeId).click();
    if(scenario.name==='bonus-close'){
     for(let i=0;i<100&&!releaseBonus;i++)await page.waitForTimeout(10);
     assert.ok(releaseBonus,'GET бонусов действительно задержан');
     await page.locator('#bkModalClose').click();
     releaseBonus();await page.waitForTimeout(300);
     assert.equal(await page.locator('#saleModal').isVisible(),false,'Закрытая просмотрочная карточка не открывает поздний чек');
     assert.equal(writes.length,0);
     assert.deepEqual(errors,[]);console.log(JSON.stringify({scenario:scenario.name,passed:true}));continue;
    }
    if(scenario.name==='save-awaited'){
     for(let i=0;i<100&&!releaseSave;i++)await page.waitForTimeout(10);
     assert.ok(releaseSave);
     assert.equal(await page.locator('#saleModal').isVisible(),false,'Продажа ждёт сохранения');
     assert.equal(writes.filter(w=>w.path.endsWith('/complete')).length,0);
     releaseSave();
    }
    if(scenario.name==='save-close-reopen'){
     for(let i=0;i<100&&!releaseSave;i++)await page.waitForTimeout(10);
     assert.ok(releaseSave,'PATCH действительно задержан');
     await page.locator('#addBookingClose').click();
     await page.locator('.cal-booking[data-id="booking-a"]').click();
     await page.waitForFunction(()=>document.querySelector('#bPhone')?.value==='79990000001');
     releaseSave();await page.waitForTimeout(300);
     assert.equal(await page.locator('#saleModal').isVisible(),false,'Позднее сохранение не открывает оплату после close/reopen того же визита');
     assert.equal(writes.filter(w=>w.path.endsWith('/complete')).length,0);
     assert.deepEqual(errors,[]);console.log(JSON.stringify({scenario:scenario.name,passed:true}));continue;
    }
    if(scenario.name==='save-rejected'){
     await page.locator('.toast').filter({hasText:'Сумма не сохранена:'}).waitFor();
     assert.equal(await page.locator('#saleModal').isVisible(),false);
     assert.equal(writes.filter(w=>w.path.endsWith('/complete')).length,0);
     assert.deepEqual(errors,[]);console.log(JSON.stringify({scenario:scenario.name,passed:true}));
     continue;
    }
    await page.locator('#saleModal').waitFor({state:'visible'});
    if(scenario.name==='step-close-reopen'){
     delayClient=true;
     await page.locator('#saleForm').dispatchEvent('submit');
     for(let i=0;i<100&&!releaseClient;i++)await page.waitForTimeout(10);
     assert.ok(releaseClient,'GET баланса действительно задержан');
     await page.locator('#saleModalClose').click();
     await page.locator('.cal-booking[data-id="booking-a"]').click();
     await page.waitForFunction(()=>document.querySelector('#bPhone')?.value==='79990000001');
     await page.locator('#bFootComplete').click();
     await page.locator('#saleModal').waitFor({state:'visible'});
     await page.locator('#saleDiscount').fill('10');
     releaseClient();await page.waitForTimeout(300);
     assert.equal(await page.locator('#salePayModal').isVisible(),false,'Поздний GET не открывает шаг оплаты нового lifecycle');
     assert.equal(await page.locator('#saleDiscount').inputValue(),'10');
     assert.equal(writes.filter(w=>w.path.endsWith('/complete')).length,0);
     assert.deepEqual(errors,[]);console.log(JSON.stringify({scenario:scenario.name,passed:true}));continue;
    }
    await page.locator('#saleForm').dispatchEvent('submit');
    await page.locator('#salePayModal').waitFor({state:'visible'});
    await page.locator('#payTiles [data-method="cash"]').click();
    if(scenario.name==='revoked-after-open'){
     await page.evaluate(permissions=>localStorage.setItem('access_token','e30.'+btoa(JSON.stringify({role:'admin',permissions,exp:4102444800}))+'.test'),basePermissions);
     await page.evaluate(()=>window.callPaymentHandler('payConfirm'));
     await page.locator('#payConfirm').dispatchEvent('click');
     await page.locator('#saleForm').dispatchEvent('submit');
     await page.waitForTimeout(100);
     assert.equal(writes.filter(w=>w.path.endsWith('/complete')).length,0,'Повторная проверка не доверяет уже открытому чеку');
     await page.locator('#salePayClose').click();
     await page.locator('#saleDiscount').press('Enter');await page.waitForTimeout(100);
     assert.equal(await page.locator('#salePayModal').isVisible(),false,'Настоящий Enter тоже не открывает оплату после отзыва права');
     assert.equal(writes.filter(w=>w.path.endsWith('/complete')).length,0);
     assert.deepEqual(errors,[]);console.log(JSON.stringify({scenario:scenario.name,passed:true}));
     continue;
    }
    await page.locator('#payConfirm').click();
    if(scenario.name.startsWith('pending-')){
     for(let i=0;i<100&&!releaseComplete;i++)await page.waitForTimeout(10);
     assert.ok(releaseComplete,'Первый POST действительно pending');
     const count=()=>writes.filter(w=>w.path.endsWith('/complete')).length;
     const closeSale=async()=>{await page.locator('#salePayClose').click();await page.locator('#saleModalClose').click();};
     const reopen=async id=>{
      await page.locator(`.cal-booking[data-id="${id}"]`).click();
      await page.waitForFunction(()=>document.querySelector('#bPhone')?.value==='79990000001');
      await page.locator('#bFootComplete').click();
      await page.locator('#saleModal').waitFor({state:'visible'});
      await page.locator('#saleDiscount').fill('10');
      await page.locator('#saleDiscount').press('Enter');
      await page.locator('#salePayModal').waitFor({state:'visible'});
      await page.locator('#payTiles [data-method="cash"]').click();
     };
     if(scenario.name==='pending-ab'){
      await closeSale();await reopen('booking-b');await page.locator('#payConfirm').click();
      for(let i=0;i<100&&!releaseSecond;i++)await page.waitForTimeout(10);
      assert.ok(releaseSecond,'Независимая запись B не заблокирована pending A');assert.equal(count(),2);
      await closeSale();await reopen('booking-b');
      releaseComplete();await page.waitForTimeout(300);
      assert.equal(await page.locator('#salePayModal').isVisible(),true,'Late A не закрывает B');
      assert.equal(await page.locator('#saleDiscount').inputValue(),'10');
      assert.equal(await page.locator('#payConfirm').innerText(),'Сохранить');
      await page.locator('#payConfirm').click();await page.waitForTimeout(150);
      assert.equal(count(),2,'Late A не освобождает pending B даже после нового шага 2');
      releaseSecond();await page.waitForTimeout(300);
      assert.equal(await page.locator('#salePayModal').isVisible(),true,'Late B не закрывает новый render B');
      assert.doesNotMatch(await page.locator('body').innerText(),/Продажа проведена/);
      await page.locator('#payConfirm').click();await page.waitForTimeout(150);
      assert.equal(count(),3,'Ответ B освобождает только собственную операцию');releaseSecond();
     }else if(scenario.name.startsWith('pending-identity-')){
      // Другое identity с разрешением всё равно не может отправить старый чек.
      await page.evaluate(kind=>localStorage.setItem('access_token','e30.'+btoa(JSON.stringify({role:'owner',company_id:kind==='pending-identity-user'?'company1':'company2',sub:kind==='pending-identity-user'?'u2':'u1',exp:4102444800}))+'.test'),scenario.name);
      await page.evaluate(()=>{void window.callPaymentHandler('payConfirm');});
      assert.equal(count(),1,'Старый шаг оплаты не принадлежит новому identity');
      releaseComplete();await page.waitForTimeout(300);
      assert.equal(await page.locator('#salePayModal').isVisible(),true,'Ответ старого identity не меняет DOM');
      assert.doesNotMatch(await page.locator('body').innerText(),/Продажа проведена/);
      await closeSale();await reopen('booking-a');await page.locator('#payConfirm').click();await page.waitForTimeout(150);
      assert.equal(count(),2,'Старая операция не блокирует новое identity после нового чека');
      await page.evaluate(()=>localStorage.setItem('access_token','e30.'+btoa(JSON.stringify({role:'admin',company_id:'company3',sub:'u3',permissions:{'bookings.edit':true},exp:4102444800}))+'.test'));
      releaseComplete();await page.waitForTimeout(300);
      await page.evaluate(()=>{void window.callPaymentHandler('payConfirm');});
      assert.equal(count(),2,'Pending не даёт право оплаты пользователю без capability');
      assert.equal(await page.locator('#salePayModal').isVisible(),true);
     }else{
      releaseComplete();await page.locator('#payError').waitFor({state:'visible'});
      await closeSale();await reopen('booking-a');await page.locator('#payConfirm').click();await page.waitForTimeout(150);
      assert.equal(count(),1,'Unknown не превращается в новую финансовую попытку после close/reopen');
     }
     assert.deepEqual(errors,[]);console.log(JSON.stringify({scenario:scenario.name,passed:true}));continue;
    }
    if(scenario.name==='complete-close-reopen'){
     for(let i=0;i<100&&!releaseComplete;i++)await page.waitForTimeout(10);
     assert.ok(releaseComplete,'POST действительно задержан');
     // Даже прямой повтор обработчика во время pending не создаёт второй POST.
     await page.evaluate(()=>{void window.callPaymentHandler('payConfirm');});
     await page.waitForTimeout(100);
     assert.equal(writes.filter(w=>w.path.endsWith('/complete')).length,1,'Повтор не проводит ещё одну оплату');
     await page.locator('#salePayClose').click();await page.locator('#saleModalClose').click();
     await page.locator('.cal-booking[data-id="booking-a"]').click();
     await page.waitForFunction(()=>document.querySelector('#bPhone')?.value==='79990000001');
     await page.locator('#bFootComplete').click();await page.locator('#saleModal').waitFor({state:'visible'});
     await page.locator('#saleDiscount').fill('10');
     await page.evaluate(()=>{void window.callPaymentHandler('payConfirm');});await page.waitForTimeout(100);
     assert.equal(writes.filter(w=>w.path.endsWith('/complete')).length,1,'Новая продажа не использует старый контекст оплаты до шага 2');
     // Независимая проверка: реальный новый шаг 2 пока первый POST pending.
     await page.locator('#saleDiscount').press('Enter');
     await page.locator('#salePayModal').waitFor({state:'visible'});
     await page.locator('#payTiles [data-method="cash"]').click();
     await page.locator('#payConfirm').click();
     await page.waitForTimeout(200);
     console.log(JSON.stringify({proof:'pending-close-reopen-step2',completePosts:writes.filter(w=>w.path.endsWith('/complete')),errors}));
     assert.equal(writes.filter(w=>w.path.endsWith('/complete')).length,1,'Повторный шаг 2 не должен отправить второй POST пока первый pending');
     releaseComplete();await page.waitForTimeout(300);
     assert.equal(await page.locator('#saleModal').isVisible(),true,'Поздний POST не закрывает новую продажу');
     assert.equal(await page.locator('#saleDiscount').inputValue(),'10');
     assert.doesNotMatch(await page.locator('body').innerText(),/Продажа проведена/);
     assert.deepEqual(errors,[]);console.log(JSON.stringify({scenario:scenario.name,passed:true}));continue;
    }
    if(scenario.name==='server-403'){
     await page.locator('#payError').waitFor({state:'visible'});
     assert.match(await page.locator('#payError').innerText(),/нужно право «Принимать оплату записи»/);
     assert.doesNotMatch(await page.locator('body').innerText(),/Продажа проведена|касса недоступна/i);
     assert.equal(await page.locator('#salePayModal').isVisible(),true);
    }else await page.locator('#saleModal').waitFor({state:'hidden'});
    assert.deepEqual(writes.filter(w=>w.path.endsWith('/complete')),[{path:'/api/bookings/booking-a/complete',method:'POST',body:{payments:[{method:'cash',amount:1000}],payment_method:'cash',discount_pct:0,bonus_spend:0}}]);
    assert.equal(requests.slice(beforePayment).includes('/api/finance/accounts'),false,'Проведение не читает общую кассу (загрузка карточки клиента — отдельный сценарий)');
    assert.ok(writes.every(w=>w.path==='/api/bookings/booking-a'||w.path==='/api/bookings/booking-a/complete'),'Право приёма оплаты не вызывает topup/refund/inventory/прочих финансовых записей');
   }
   assert.deepEqual(errors,[]);
   console.log(JSON.stringify({scenario:scenario.name,passed:true}));
  }finally{await page.close();}
 }
}finally{await browser.close();}
