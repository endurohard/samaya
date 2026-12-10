// Собранная настоящая форма: смена клиента не должна сохранять прежнюю личность.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const {chromium}=await import(process.env.SAMAYA_PLAYWRIGHT_PATH || 'playwright');
const browser=await chromium.launch({channel:'chrome',headless:true});
const dist=new URL('../dist/',import.meta.url).pathname;
const clients=[{id:'client-a',full_name:'Иванова Амина Ёлкина',phone:'79990000001'},{id:'client-b',full_name:'Белова Марина',phone:'79990000002'}];
const service={id:'s1',name:'Процедура',duration_minutes:60,price:1000,is_active:true};
const booking={id:'booking-a',client_id:clients[0].id,client_phone:clients[0].phone,client_name:clients[0].full_name,master_id:'m1',city:'Каспийск',status:'pending',starts_at:'2026-12-10T09:00:00Z',ends_at:'2026-12-10T10:00:00Z',total_price:1000,services:[{service_id:'s1',service_name:service.name,price:1000,duration_minutes:60}]};
try {
 for(const width of (process.env.SAMAYA_CLEAR_WIDTHS||'320,393,768,1280').split(',').map(Number)) {
  const page=await browser.newPage({viewport:{width,height:852},timezoneId:'Europe/Moscow',hasTouch:true,isMobile:width<768});
  const writes=[],errors=[];

  let holdDetail=false, releaseDetail=null;
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',async route=>{
   const req=route.request(),u=new URL(req.url());
   if(u.hostname!=='samaya.test')return route.abort();
   if(u.pathname.startsWith('/api/')){

    if(u.pathname==='/api/clients/client-a'&&holdDetail){
     holdDetail=false;
     return new Promise(resolve=>{releaseDetail=()=>route.fulfill({json:{...clients[0],balance:99999}}).then(resolve);});
    }
    if(req.method()!=='GET'){
     if(/^\/api\/(bookings|clients|finance|salons\/schedule)(\/|$)/.test(u.pathname))writes.push({path:u.pathname,body:req.postDataJSON()});
     return route.fulfill({status:422,json:{error:'fixture: запись не выполняется'}});
    }
    const data=u.pathname==='/api/salons/masters'?{items:[{id:'m1',display_name:'Врач',position:'Врач',is_active:true,provides_services:true}]}
     :u.pathname==='/api/salons/services'?{items:[service]}
     :u.pathname==='/api/bookings'?{items:[booking]}
     :['/api/bookings/slots','/api/bookings/staff-slots'].includes(u.pathname)?{items:[{starts_at:'2026-12-10T07:00:00Z'}],meta:{timezone:'Europe/Moscow'}}
     :u.pathname==='/api/clients'?{items:clients.filter(c=>c.full_name.toLowerCase().includes((u.searchParams.get('search')||'').toLowerCase()))}
     :u.pathname.startsWith('/api/clients/client-')?{...clients.find(c=>u.pathname.endsWith(c.id)),balance:12345,bonus_balance:777}:{items:[]};
    return route.fulfill({json:data});
   }
   const file=u.pathname==='/'?'index.html':u.pathname.slice(1);
   try{await route.fulfill({body:await readFile(dist+file),contentType:file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':'text/html'});}catch{await route.fulfill({status:404,body:''});}
  });
  await page.addInitScript(()=>{
   localStorage.setItem('access_token','e30.'+btoa(JSON.stringify({role:'owner',company_id:'company1',exp:4102444800}))+'.test');
   localStorage.setItem('user',JSON.stringify({id:'u1',role:'owner',full_name:'Тест'}));
  });
  try{
   await page.goto('http://samaya.test/#journal');
   await page.waitForFunction(()=>document.querySelector('.cal-master-col'));
   await page.locator('#journalDate').evaluate(el=>{el.value='2026-12-10';el.dispatchEvent(new Event('change',{bubbles:true}));});
   await page.locator('#journalCity').selectOption('Каспийск');
   await page.locator('.cal-booking').waitFor();
   await page.locator('.cal-master-col').tap({position:{x:40,y:61}});
   await page.locator('#slotPopoverAdd').tap();
   await page.locator('#bCity').selectOption('Каспийск');
   await page.locator('.bk-combo-trigger').tap();
   await page.locator('.bk-combo-opt[data-service-id="s1"]').tap();
   await page.waitForFunction(()=>document.querySelector('#bTime')?.value==='10:00');
   const input=page.locator('#bClientSearch');
   const pick=async (q,name)=>{await input.fill(q);await page.locator('.client-suggest-item').filter({hasText:name}).tap();};
   const submit=async()=>{await page.locator('#addBookingForm').dispatchEvent('submit');await page.waitForTimeout(80);};
   await pick('Иванова',clients[0].full_name);
   assert.equal(await page.locator('#bPhone').inputValue(),clients[0].phone);
   assert.equal(await page.locator('#bClientSelected').isVisible(),true);
   // Первая вертикаль: выбран A → ищем B. Проверяем также реальный write-builder.
   await input.fill('Б');
   assert.equal(await page.locator('#bClientSelected').isVisible(),false,'Поиск B атомарно убирает карточку A');
   assert.equal(await page.locator('#bClientSelected').textContent(),'','Не остаются старые деньги, история и личность');
   assert.equal(await page.locator('#bPhoneWrap').isVisible(),true);
   for(const id of ['bPhone','bLastName','bFirstName','bMiddleName'])assert.equal(await page.locator('#'+id).inputValue(),'');
   assert.equal(await page.locator('#bFootTopup').isVisible(),false);
   await submit();assert.deepEqual(writes,[],'Builder не принимает телефон A и не создаёт клиентов при поиске B');
   // Очистка после выбора, focus/blur без изменения и новый выбор B.
   await pick('Иванова',clients[0].full_name);
   await page.locator('#bDate').focus();await input.focus();
   assert.equal(await page.locator('#bClientSelected').isVisible(),true,'Один focus/blur сохраняет выбор');
   await input.fill('');
   assert.equal(await page.locator('#bClientSelected').textContent(),'');
   assert.equal(await page.locator('#bClientSelected').isVisible(),false);
   assert.equal(await page.locator('#bPhoneWrap').isVisible(),true);
   for(const id of ['bPhone','bLastName','bFirstName','bMiddleName'])assert.equal(await page.locator('#'+id).inputValue(),'');
   await submit();assert.deepEqual(writes,[],'Очистка не оставляет скрытый payload A');
   await pick('Белова',clients[1].full_name);
   await submit();
   assert.equal(writes.length,1,'Положительный контроль: тот же builder реально отправляет B');
   assert.equal(writes[0].path,'/api/bookings');
   assert.equal(writes[0].body.client_phone,clients[1].phone);
   assert.equal(writes[0].body.client_name,clients[1].full_name);
   // Автозаполнение браузера может прислать input даже скрытому ручному полю.
   for(const [id,value] of [['bPhone','79991112233'],['bFirstName','Новая'],['bLastName','НоваяФамилия'],['bMiddleName','НовоеОтчество']]){
    await pick('Иванова',clients[0].full_name);
    await page.locator('#'+id).evaluate((el,value)=>{el.value=value;el.dispatchEvent(new Event('input',{bubbles:true}));},value);
    assert.equal(await page.locator('#'+id).inputValue(),value,'Не стираем только что введённое новое значение');
    assert.equal(await page.locator('#bClientSelected').isVisible(),false,'Правка ручной личности снимает карточку A');
    assert.equal(await input.inputValue(),'','Метка A тоже снята');
    for(const other of ['bPhone','bLastName','bFirstName','bMiddleName'].filter(other=>other!==id))assert.equal(await page.locator('#'+other).inputValue(),'','Остальные автополя A сняты');
   }
   // Тот же id выбран заново: сравнения только по id недостаточно.
   holdDetail=true;releaseDetail=null;
   await pick('Иванова',clients[0].full_name);
   for(let i=0;i<100&&!releaseDetail;i++)await page.waitForTimeout(10);
   assert.ok(releaseDetail,'Первый запрос баланса A удержан');
   await input.fill('');
   await pick('Иванова',clients[0].full_name);
   await page.waitForFunction(()=>document.querySelector('#bClientBalance')?.textContent.includes('12'));
   const freshBalance=await page.locator('#bClientBalance').textContent();
   await releaseDetail();await page.waitForTimeout(80);
   assert.equal(await page.locator('#bClientBalance').textContent(),freshBalance,'Поздний старый render A не меняет новую карточку того же A');
   for(const destination of ['','Б','selected-b']){
    holdDetail=true;releaseDetail=null;
    await pick('Иванова',clients[0].full_name);
    for(let i=0;i<100&&!releaseDetail;i++)await page.waitForTimeout(10);
    assert.ok(releaseDetail);
    if(destination==='selected-b'){
     await pick('Белова',clients[1].full_name);
     await page.waitForFunction(()=>document.querySelector('#bClientBalance')?.textContent.includes('12'));
    }
    else await input.fill(destination);
    const card=await page.locator('#bClientSelected').textContent();
    await releaseDetail();await page.waitForTimeout(80);
    assert.equal(await page.locator('#bClientSelected').textContent(),card,'Старый баланс A не оживляет карточку после '+destination);
    assert.doesNotMatch(card,/Иванова|99\s*999/);
   }
   // Новый ручной ввод остаётся при последующих символах поиска и реально отправляется.
   await input.fill('');
   await page.locator('#bPhone').fill('79991112233');
   await page.locator('#bLastName').fill('Новая');
   await page.locator('#bFirstName').fill('Личность');
   await input.fill('Неизвестный');
   assert.equal(await page.locator('#bPhone').inputValue(),'79991112233');
   await submit();
   assert.equal(writes.length,2);
   assert.equal(writes[1].body.client_phone,'79991112233');
   assert.equal(writes[1].body.client_name,'Новая Личность');
   // Редактирование из настоящего журнала, закрытие и повторное открытие.
   await page.locator('#addBookingClose').tap();

   for(let iteration=0;iteration<2;iteration++){
    if(iteration===0){holdDetail=true;releaseDetail=null;}
    await page.locator('.cal-booking').first().tap();
    await page.waitForFunction(()=>document.querySelector('#addBookingTitle')?.textContent==='Изменение записи');
    assert.match(await input.inputValue(),/Иванова/);
    assert.equal(await page.locator('#bPhone').inputValue(),clients[0].phone);
    assert.equal(await page.locator('#bClientSelected').isVisible(),true);
    assert.equal(await page.locator('#bPhoneWrap').isVisible(),false);
    if(iteration===0){await input.fill('Б');await submit();assert.equal(writes.length,2,'Правка тоже не отправляет A во время поиска B');}
    else {
     await page.waitForFunction(()=>document.querySelector('#bClientBalance')?.textContent.includes('12'));
     const fresh=await page.locator('#bClientBalance').textContent();
     assert.ok(releaseDetail);await releaseDetail();await page.waitForTimeout(80);
     assert.equal(await page.locator('#bClientBalance').textContent(),fresh,'Ответ до закрытия не меняет переоткрытую existing-карточку');
     await submit();assert.equal(writes.length,3);assert.equal(writes[2].path,'/api/bookings/booking-a');assert.equal(writes[2].body.client_phone,clients[0].phone);assert.equal(writes[2].body.client_name,clients[0].full_name);
    }
    await page.locator('#addBookingClose').tap();
   }
   assert.equal(writes.filter(w=>w.path.startsWith('/api/clients')).length,0,'Клиенты сами не создаются');
   assert.deepEqual(errors,[]);
   console.log(JSON.stringify({width,queryInvalidation:true,clear:true,manualPreserved:true,selectedBPayload:true,existingEditReopen:true,detailGenerations:true,blockedStalePayload:true,passed:true}));
  }finally{await page.close();}
 }
}finally{await browser.close();}
