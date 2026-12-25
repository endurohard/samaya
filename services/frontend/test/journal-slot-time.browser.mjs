// Настоящий клик по журналу; собранный UI, только локальные сетевые фикстуры.
import assert from 'node:assert/strict';
import {readFile, mkdir} from 'node:fs/promises';
const {chromium}=await import(process.env.SAMAYA_PLAYWRIGHT_PATH || 'playwright');
const browser=await chromium.launch({channel:'chrome',headless:true});
const dist=new URL('../dist/',import.meta.url).pathname;
const screenshots=process.env.SAMAYA_SLOT_SCREENSHOTS;
const masters=[{id:'m0',display_name:'Другой врач',position:'Врач',is_active:true,provides_services:true},{id:'m1',display_name:'Балакеримова Зухра',position:'Врач',is_active:true,provides_services:true}];
const service={id:'s1',name:'Процедура',duration_minutes:60,price:1000,is_active:true};
try {
 for(const width of (process.env.SAMAYA_SLOT_WIDTHS||'320,393,768,1280').split(',').map(Number)) {
 for(const context of (process.env.SAMAYA_SLOT_CONTEXTS||'ambiguous,shift,explicit,unavailable').split(',')) {
  const knownCity=context==='shift'||context==='explicit';
  const page=await browser.newPage({viewport:{width,height:852},timezoneId:'Europe/Moscow',hasTouch:true,isMobile:width<768});
  await page.clock.setFixedTime(new Date('2026-12-10T09:00:00+03:00'));
  const errors=[],writes=[],slots=[];
  let failSlots=false, slowNext=false, releaseSlow=null, slowCity=false, releaseCity=null;
  page.on('pageerror',e=>errors.push(e.message));
  page.on('dialog',d=>{errors.push('native dialog '+d.type());void d.dismiss();});
  await page.route('**/*',async route=>{
   const request=route.request(),u=new URL(request.url());
   if(u.hostname!=='samaya.test')return route.abort();
   if(u.pathname.startsWith('/api/')){
    if(request.method()!=='GET' && /\/api\/(bookings|salons\/schedule)/.test(u.pathname))writes.push({path:u.pathname,body:request.postDataJSON()});
    if(['/api/bookings/slots','/api/bookings/staff-slots'].includes(u.pathname)){
     slots.push(Object.fromEntries(u.searchParams));
     if(failSlots)return route.fulfill({status:503,json:{error:'fixture unavailable'}});
     if(slowNext){slowNext=false;return new Promise(resolve=>{releaseSlow=()=>route.fulfill({json:{items:[{starts_at:'2026-12-10T06:00:00Z'}],meta:{timezone:'Europe/Moscow'}}}).then(resolve);});}
    }
    if(u.pathname==='/api/salons/schedule/m1'&&slowCity){
     slowCity=false;
     return new Promise(resolve=>{releaseCity=()=>route.fulfill({json:{items:[{work_date:'2026-12-10',is_day_off:false,start_time:'09:00:00',end_time:'18:00:00',city:'Каспийск'}]}}).then(resolve);});
    }
    const data=u.pathname==='/api/salons/masters'?{items:masters}
     :u.pathname==='/api/salons/services'?{items:[service]}
     :u.pathname==='/api/bookings'?{items:[],meta:{timezone:'Europe/Moscow'}}
     :u.pathname==='/api/salons/schedule/m1'?{items:(context==='shift'?['Каспийск']:['Москва','Каспийск']).map(city=>({work_date:'2026-12-10',is_day_off:false,start_time:'09:00:00',end_time:'18:00:00',city}))}
     :['/api/bookings/slots','/api/bookings/staff-slots'].includes(u.pathname)?{items:(JSON.parse(u.searchParams.get('duration_overrides')||'{}').s1===120?['07:00']:context==='unavailable'?['08:00']:['07:00','08:00']).map(time=>({starts_at:`2026-12-10T${time}:00Z`})),meta:{timezone:'Europe/Moscow'}}:{items:[]};
    return route.fulfill({json:data});
   }
   const file=u.pathname==='/'?'index.html':u.pathname.slice(1);
   try{await route.fulfill({body:await readFile(dist+file),contentType:file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':file.endsWith('.html')?'text/html':'image/png'});}catch{await route.fulfill({status:404,body:''});}
  });
  await page.addInitScript(()=>{
   localStorage.setItem('access_token','e30.'+btoa(JSON.stringify({role:'owner',company_id:'company1',exp:4102444800}))+'.test');
   localStorage.setItem('user',JSON.stringify({id:'u1',role:'owner',full_name:'Тест'}));
  });
  try{
   await page.goto('http://samaya.test/#journal');
   await page.waitForFunction(()=>document.querySelector('.cal-master-col'));

   if(context==='explicit')await page.locator('#journalCity').selectOption('Каспийск');
   const col=page.locator('.cal-master-col').nth(1);
   await col.tap({position:{x:40,y:61}});
   await page.locator('#slotPopoverAdd').tap();
   await page.locator('#addBookingBlock').waitFor({state:'visible'});
   await page.waitForTimeout(100);
   assert.equal(await page.locator('#bMaster').inputValue(),'m1');
   assert.equal(await page.locator('#bDate').inputValue(),'2026-12-10');
   assert.match(await page.locator('#bTime option:checked').innerText(),/10:00.*не проверено/,'Нажатое время видно сразу, но не названо доступным');
   assert.equal(await page.locator('#bTime').inputValue(),'','Непроверенный старт не является подтверждением');
   const timeBox=await page.locator('#bTime').boundingBox();
   assert.ok(timeBox.y>=95&&timeBox.y+timeBox.height<750,'Нажатое время видно в первом экране, фокус клиента не прокрутил его за шапку');
   assert.equal(await page.locator('#bCity').inputValue(),knownCity?'Каспийск':'','Город только из явного контекста или однозначной смены');
   assert.match(await page.locator('#bSlots').innerText(),knownCity?/услугу/:/услугу.*город|город.*услугу/);
   if(knownCity)assert.doesNotMatch(await page.locator('#bSlots').innerText(),/выберите.*город/i);
   assert.doesNotMatch(await page.locator('#bSlots').innerText(),/выберите мастера/i);
   assert.equal(await page.locator('#addBookingSubmit').isDisabled(),true);
   assert.deepEqual(writes,[]);
   assert.deepEqual(errors,[]);
   if(screenshots){await mkdir(screenshots,{recursive:true});await page.screenshot({path:`${screenshots}/journal-slot-${width}-${context}-pending.png`});}
   await page.locator('#bCity').selectOption('Каспийск');
   await page.locator('.bk-combo-trigger').tap();
   await page.locator('.bk-combo-opt[data-service-id="s1"]').tap();
   if(context==='unavailable'){
    await page.waitForFunction(()=>document.querySelector('#bSlots')?.textContent.includes('10:00 недоступно'));
    assert.equal(await page.locator('#bTime').inputValue(),'','Первый нажатый старт уже занят — никакого автосдвига');
    assert.equal(await page.locator('#addBookingSubmit').isDisabled(),true);
    assert.equal(await page.locator('#bTime option[value="11:00"]').count(),1);
   }else{
    await page.waitForFunction(()=>document.querySelector('#bTime')?.value==='10:00');
    assert.equal(await page.locator('#addBookingSubmit').isDisabled(),false);
   }
   await page.locator('#bTime').selectOption('11:00');
   assert.equal(await page.locator('#bTime').inputValue(),'11:00');
   assert.equal(slots.at(-1).city,'Каспийск');
   // Отсутствие текущего старта при новой длительности не должно сдвигать его молча.
   await page.locator('.bk-svc-duration').evaluate(el=>{el.value='120';el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));});
   await page.waitForFunction(()=>document.querySelector('#bSlots')?.textContent.includes('недоступно'));
   assert.equal(await page.locator('#bTime').inputValue(),'');
   assert.match(await page.locator('#bTime option:checked').innerText(),/11:00.*недоступно/);
   assert.equal(await page.locator('#addBookingSubmit').isDisabled(),true);
   assert.equal(await page.locator('#bTime option[value="10:00"]').count(),1,'Есть проверенные альтернативы');
   if(screenshots)await page.screenshot({path:`${screenshots}/journal-slot-${width}-${context}-unavailable.png`});
   await page.locator('#bTime').selectOption('10:00');
   assert.equal(await page.locator('#addBookingSubmit').isDisabled(),false,'Выбор альтернативы обновляет разрешение');
   for(const [selector,other,original] of [['#bCity','Москва','Каспийск'],['#bDate','2026-12-11','2026-12-10'],['#bMaster','m0','m1']]){
    slowNext=true;releaseSlow=null;
    const pending=await page.locator(selector).evaluate((el,value)=>{el.value=value;el.dispatchEvent(new Event('change',{bubbles:true}));return {time:document.getElementById('bTime').value,disabled:document.getElementById('addBookingSubmit').disabled,warnHidden:document.getElementById('bTimeWarn').hidden};},other);
    assert.deepEqual(pending,{time:'',disabled:true,warnHidden:true},'Смена контекста синхронно снимает старое подтверждение');
    for(let i=0;i<100&&!releaseSlow;i++)await page.waitForTimeout(10);
    assert.ok(releaseSlow,'Старый запрос удержан');
    await page.locator(selector).evaluate((el,value)=>{el.value=value;el.dispatchEvent(new Event('change',{bubbles:true}));},original);
    await page.waitForFunction(()=>document.querySelector('#bTime')?.value==='10:00');
    await releaseSlow();await page.waitForTimeout(60);
    assert.equal(await page.locator('#bTime option[value="09:00"]').count(),0,'Устаревший ответ не заменяет свежие старты');
    assert.equal(await page.locator('#bTime').inputValue(),'10:00');
   }
   failSlots=true;
   await page.locator('#bDate').dispatchEvent('change');
   await page.waitForFunction(()=>document.querySelector('#bSlots')?.textContent.includes('Не удалось'));
   assert.equal(await page.locator('#bTime').inputValue(),'');
   assert.equal(await page.locator('#addBookingSubmit').isDisabled(),true);
   failSlots=false;
   await page.locator('#bSlotsRetry').tap();
   await page.waitForFunction(()=>document.querySelector('#bTime')?.value==='10:00');
   await page.locator('#bPhone').fill('+79000000000');
   await page.locator('#bFirstName').fill('Тест');
   const created=page.waitForRequest(r=>new URL(r.url()).pathname==='/api/bookings'&&r.method()==='POST');
   await page.locator('#addBookingSubmit').tap();
   assert.deepEqual((await created).postDataJSON(),{master_id:'m1',service_ids:['s1'],starts_at:'2026-12-10T10:00:00+03:00',client_phone:'+79000000000',city:'Каспийск',duration_overrides:{s1:120},client_name:'Тест'});
   await page.locator('#addBookingBlock').waitFor({state:'hidden'});
   await page.locator('.cal-master-col').nth(1).tap({position:{x:40,y:61}});
   await page.locator('#slotPopoverBlock').tap();
   await page.waitForFunction(()=>document.querySelector('#addBookingTitle').textContent==='Занять время');
   await page.waitForFunction(()=>document.querySelector('#bTime')?.value==='10:00');
   const blocked=page.waitForRequest(r=>new URL(r.url()).pathname==='/api/bookings/blocks'&&r.method()==='POST');
   await page.locator('#addBookingSubmit').tap();
   assert.deepEqual((await blocked).postDataJSON(),{master_id:'m1',starts_at:'2026-12-10T10:00:00+03:00',ends_at:'2026-12-10T11:00:00+03:00',color:'#9aa0a6',city:knownCity?'Каспийск':null});
   if(context==='ambiguous'){
    await page.locator('#addBookingBlock').waitFor({state:'hidden'});
    slowCity=true;
    await page.locator('.cal-master-col').nth(1).tap({position:{x:40,y:61}});
    await page.locator('#slotPopoverAdd').tap();
    for(let i=0;i<100&&!releaseCity;i++)await page.waitForTimeout(10);
    assert.ok(releaseCity);
    await page.locator('#bDate').evaluate(el=>{el.value='2026-12-11';el.dispatchEvent(new Event('change',{bubbles:true}));el.value='2026-12-10';el.dispatchEvent(new Event('change',{bubbles:true}));});
    await releaseCity();await page.waitForTimeout(60);
    assert.equal(await page.locator('#bCity').inputValue(),'','Старый city-read не применяется даже после возврата к тем же полям');
    assert.equal(await page.locator('#addBookingSubmit').isDisabled(),true);
   }
   assert.equal(writes.filter(w=>w.path.startsWith('/api/salons/schedule')).length,0);
   assert.deepEqual(errors,[]);
   console.log(JSON.stringify({width,context,passed:true,requested:'10:00',durationInvalidation:true,staleContexts:3,retry:true,exactBookingAndBlockBodies:true}));
  }finally{await page.close();}
 }
 }
}finally{await browser.close();}
