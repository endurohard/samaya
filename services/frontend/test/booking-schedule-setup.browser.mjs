// Проверяем настоящий собранный UI касаниями; сеть изолирована API-фикстурами.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const {chromium}=await import(process.env.SAMAYA_PLAYWRIGHT_PATH || 'playwright');
const browser=await chromium.launch({channel:'chrome',headless:true});
const dist=new URL('../dist/',import.meta.url).pathname;
const service={id:'s1',name:'Тестовая процедура',duration_minutes:83,price:1000,is_active:true};
const masters=[{id:'m1',display_name:'Тестовый врач',position:'Врач-косметолог',is_active:true,provides_services:true}];
const legacyBooking={id:'legacy',master_id:'m1',starts_at:'2027-02-04T07:00:00Z',ends_at:'2027-02-04T08:23:00Z',status:'confirmed',city:null,client_name:'Старый клиент',client_phone:'+79001234567',total_price:1000,notes:'Старая заметка',services:[{service_id:'s1',service_name:service.name,duration_minutes:83,price:1000}]};
const failures=[];
try {
 for(const scenario of [{width:393,legacyEdit:true},{width:1280,legacyEdit:true,createMissing:true},{width:393,legacyEdit:true,dayOff:true,city:'Каспийск'},{width:393,emptyBlock:true},{width:1280,emptyBlock:true},{width:393,dayOff:false},{width:1280,dayOff:true},{width:393,dayOff:true,city:'Москва'},{width:393,role:'admin',denied:true},{width:1280,role:'master',denied:true},{width:393,existing:true},{width:1280,readFail:true},{width:393,saveFail:true},{width:1280,race:true},{width:393,casRace:true},{width:393,city:'Каспийск'},{width:1280,closed:true},{width:393,noHours:true},{width:1280,hoursFail:true},{width:393,pendingSave:true},{width:1280,dateRefresh:true}]) {
  if(process.env.SAMAYA_LEGACY_SHIFT_ONLY&&!scenario.legacyEdit)continue;
  const {width,dayOff}=scenario;let saved=false,raceChanged=false,readback=0;
  const page=await browser.newPage({viewport:{width,height:852},timezoneId:'Europe/Moscow',hasTouch:true,isMobile:width<768});
  page.setDefaultTimeout(7500);
  const errors=[],slots=[],writes=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('dialog',dialog=>{errors.push('Запрещённый native dialog: '+dialog.type());dialog.dismiss();});
  await page.route('**/*',async route=>{
   const request=route.request(),u=new URL(request.url());
   if(u.hostname!=='samaya.test')return route.abort();
   if(u.pathname.startsWith('/api/')) {
    if(saved&&u.pathname==='/api/salons/schedule/m1'&&request.method()==='GET'&&u.searchParams.get('from')==='2027-02-04'&&u.searchParams.get('to')==='2027-02-04')readback++;
    if(request.method()!=='GET'){
     writes.push({path:u.pathname,body:request.postDataJSON()});
     if(u.pathname==='/api/salons/schedule/m1'){
      if(scenario.saveFail)return route.fulfill({status:403,json:{message:'Недостаточно прав для изменения графика'}});
      if(scenario.casRace)return route.fulfill({status:409,json:{code:'SCHEDULE_CHANGED',message:'График изменился. Повторите выбор даты.'}});
      if(scenario.pendingSave)await new Promise(resolve=>setTimeout(resolve,300));
      saved=true;
     }
    }
    if(u.pathname==='/api/salons/schedule/m1'&&scenario.readFail)return route.fulfill({status:500,json:{error:'test failure'}});
    if(['/api/bookings/slots','/api/bookings/staff-slots'].includes(u.pathname))slots.push(JSON.parse(u.searchParams.get('duration_overrides')||'{}'));
    if(u.pathname==='/api/salons/schedule/organization-hours'&&scenario.hoursFail)return route.fulfill({status:503,json:{error:'hours unavailable'}});
    if(u.pathname==='/api/salons/schedule/organization-hours')return route.fulfill({json:{date:u.searchParams.get('date'),city:u.searchParams.get('city'),status:scenario.closed?'closed':scenario.noHours?'missing':'open',start_time:scenario.closed||scenario.noHours?null:u.searchParams.get('date')==='2027-02-05'?'11:25':'09:15',end_time:scenario.closed||scenario.noHours?null:'19:45',source:'company_profile.daily'}});
    const data=scenario.legacyEdit&&u.pathname==='/api/bookings'?{items:[legacyBooking]}:scenario.legacyEdit&&u.pathname==='/api/bookings/legacy'?legacyBooking:u.pathname==='/api/salons/schedule/m1'?{items:(saved||scenario.existing||(scenario.race&&raceChanged))?[{work_date:'2027-02-04',is_day_off:false,start_time:'09:00:00',end_time:'18:00:00',city:'Каспийск'}]:dayOff?[{work_date:'2027-02-04',is_day_off:true,start_time:null,end_time:null,city:scenario.city?'Каспийск':null}]:[]}
     :u.pathname==='/api/salons/masters'?{items:masters}
     :u.pathname==='/api/salons/services'?{items:[service]}
     :['/api/bookings/slots','/api/bookings/staff-slots'].includes(u.pathname)?{items:[{starts_at:'2027-02-04T07:00:00Z'}],meta:{timezone:'Europe/Moscow',...(!saved?{schedule:'day_off_or_missing'}:{})}}:{items:[]};
    return route.fulfill({json:data});
   }
   const file=u.pathname==='/'?'index.html':u.pathname.slice(1);
   try {const body=await readFile(dist+file);await route.fulfill({body,contentType:file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':file.endsWith('.html')?'text/html':'image/png'});}catch{await route.fulfill({status:404,body:''});}
  });
  await page.addInitScript(({role,denied})=>{
   localStorage.setItem('access_token','e30.'+btoa(JSON.stringify({role:role||'owner',permissions:{'bookings.view':true,'schedule.view':true,'schedule.edit':!denied},exp:4102444800}))+'.test');
   localStorage.setItem('journalMode','list');
   localStorage.setItem('user',JSON.stringify({id:'u1',role:role||'owner',full_name:'Тест'}));
  },scenario);
  try {
   await page.goto('http://samaya.test/#journal');
   await page.waitForFunction(()=>document.querySelector('#bMaster option[value="m1"]'));
   if(scenario.legacyEdit){
    await page.locator('#journalDate').evaluate(el=>{el.value='2027-02-04';el.dispatchEvent(new Event('change',{bubbles:true}));});
    await page.locator('[data-booking-id="legacy"]').tap();
    await page.waitForFunction(()=>document.querySelector('#addBookingTitle').textContent==='Изменение записи');
    await page.locator('#bDate').dispatchEvent('change');
    await page.locator('#bNotes').fill('Исправленная заметка');
    if(dayOff){
     await page.locator('#bScheduleRecheck').waitFor({state:'visible'});
     assert.equal(await page.getByRole('button',{name:'Заменить выходной сменой'}).count(),0,'Изменение записи не разрешает заменять сохранённый выходной');
    }else{
     const panel=page.locator('.bk-schedule-setup');
     await panel.waitFor({state:'visible'});
     if(scenario.createMissing){
      await panel.locator('[name="shift_city"]').selectOption('Каспийск');
      await page.waitForFunction(()=>document.querySelector('[name="shift_start"]')?.value==='09:15');
      await panel.locator('[name="shift_start"]').fill('09:00');
      await panel.locator('[name="shift_end"]').fill('18:00');
      await panel.getByRole('button',{name:'Создать смену'}).tap();
      await page.waitForFunction(()=>!document.querySelector('.bk-schedule-setup'));
     }else{
      // Даже частично заполненное время с stepMismatch не должно валидировать основную запись.
      await panel.locator('[name="shift_start"]').fill('09:01');
      assert.equal(await panel.locator('[name="shift_start"]').evaluate(el=>el.form),null);
     }
    }
    assert.equal(await page.locator('#bTime').inputValue(),'10:00');
    assert.equal(await page.locator('#addBookingForm').evaluate(form=>form.checkValidity()),true,'Поля быстрой смены не блокируют старую запись');
    const patched=page.waitForRequest(r=>new URL(r.url()).pathname==='/api/bookings/legacy'&&r.method()==='PATCH');
    await page.locator('#addBookingSubmit').tap();
    const body=(await patched).postDataJSON();
    assert.equal(body.notes,'Исправленная заметка');
    assert.equal(body.city??null,null,'PATCH заметки не присваивает записи город смены');
    const shifts=writes.filter(x=>x.path.startsWith('/api/salons/schedule/'));
    assert.equal(shifts.length,scenario.createMissing?1:0);
    if(scenario.createMissing){
     assert.equal(shifts[0].body.items[0].city,'Каспийск');
     assert.equal(shifts[0].body.items[0].expected,null);
     assert.ok(readback>=1);
    }
    assert.deepEqual(errors,[]);console.log(JSON.stringify({scenario,passed:true,legacyEdit:true}));continue;
   }
   await page.locator(await page.locator('#addBookingToggle').isVisible()?'#addBookingToggle':'#journalFab').tap();
   if(scenario.emptyBlock){
    await page.locator('#bDate').fill('2027-02-04');
    await page.locator('#bDate').dispatchEvent('change');
    await page.locator('#addBookingTabs [data-mode="block"]').tap();
    await page.locator('#bTime').selectOption('10:05');
    assert.equal(await page.locator('#addBookingForm').evaluate(form=>form.checkValidity()),true,'Пустая скрытая услуга/телефон не валидируют блок');
    const request=page.waitForRequest(request=>new URL(request.url()).pathname==='/api/bookings/blocks'&&request.method()==='POST');
    await page.locator('#addBookingSubmit').tap();
    assert.equal((await request).postDataJSON().starts_at,'2027-02-04T10:05:00+03:00');
    assert.equal(writes.filter(x=>x.path.startsWith('/api/salons/schedule/')).length,0,'Для блока смена не требуется');
    assert.deepEqual(errors,[]);
    console.log(JSON.stringify({scenario,passed:true,emptyBlock:true}));
    continue;
   }
   // Новая запись требует явного города до запроса проверенных стартов.
   await page.locator('#bCity').selectOption(scenario.city || 'Москва');
   await page.locator('.bk-combo-trigger').tap();
   await page.locator('.bk-combo-opt[data-service-id="s1"]').tap();
   await page.locator('#bDate').fill('2027-02-04');
   await page.locator('#bDate').dispatchEvent('change');
   if(scenario.city){await page.locator('#bCity').selectOption(scenario.city);}
   await page.locator('#bPhone').fill('+79001234567');
   await page.locator('#bFirstName').fill('Тестовый клиент');
   await page.locator('.bk-svc-price').fill('1234');
   if(scenario.denied||scenario.existing||scenario.readFail||(dayOff&&scenario.city==='Москва')){
    const expected=scenario.denied?'Обратитесь к администратору':scenario.existing?'уже задана смена':dayOff?'другого города недоступна':'Не удалось проверить график';
    await page.waitForFunction(text=>document.getElementById('bSlots').textContent.includes(text),expected);
    assert.equal(await page.locator('.bk-schedule-setup').count(),0,'Нет опасной кнопки при запрете/ошибке/существующей смене');
    assert.equal(await page.locator('#addBookingSubmit').isDisabled(),true);
    assert.equal(writes.filter(x=>x.path.startsWith('/api/salons/schedule/')).length,0);
    console.log(JSON.stringify({scenario,passed:true,safeBlocked:true}));
    continue;
   }
   const panel=page.locator('.bk-schedule-setup');
   await panel.waitFor({state:'visible',timeout:2000});
   assert.equal(writes.filter(x=>x.path.startsWith('/api/salons/schedule/')).length,0,'Смена не создаётся автоматически');
   assert.match(await panel.innerText(),dayOff?/отмечен выходной/i:/Задать смену на выбранную дату/);
   assert.equal(await page.locator('#addBookingSubmit').isDisabled(),true,'Нет слотов — явное блокирование, не native validation');
   assert.match(await page.locator('#bAvailabilityHint').innerText(),/недоступно/i);
   assert.equal(await panel.locator('[name="shift_city"]').inputValue(),'','Город требуется выбрать явно, даже если в карточке есть город');
   await panel.locator('button').tap();
   assert.equal(writes.filter(x=>x.path.startsWith('/api/salons/schedule/')).length,0,'До выбора города никаких записей');
   if(scenario.dateRefresh){
    await panel.locator('[name="shift_city"]').selectOption('Москва');
    await page.waitForFunction(()=>document.querySelector('[name="shift_start"]')?.value==='09:15');
    await panel.locator('[name="shift_start"]').fill('06:00');
    await page.locator('#bDate').fill('2027-02-05');await page.locator('#bDate').dispatchEvent('change');
    await page.waitForFunction(()=>document.querySelector('.bk-schedule-setup')?.textContent.includes('2027-02-05'));
    assert.equal(await panel.locator('[name="shift_city"]').inputValue(),'');
    assert.equal(await panel.locator('[name="shift_start"]').inputValue(),'','Часы предыдущей даты очищены');
    await panel.locator('[name="shift_city"]').selectOption('Москва');
    await page.waitForFunction(()=>document.querySelector('[name="shift_start"]')?.value==='11:25');
    await page.locator('#bDate').fill('2027-02-04');await page.locator('#bDate').dispatchEvent('change');
    await page.waitForFunction(()=>document.querySelector('.bk-schedule-setup')?.textContent.includes('2027-02-04'));
    assert.equal(await panel.locator('[name="shift_city"]').inputValue(),'');
   }
   await panel.locator('[name="shift_city"]').selectOption('Каспийск');
   if(scenario.closed||scenario.noHours||scenario.hoursFail){
    await page.waitForFunction(()=>/закрыта|не заданы/.test(document.querySelector('.bk-shift-hours')?.textContent||''));
    assert.equal(await panel.locator('[name="shift_start"]').inputValue(),'');
    assert.equal(await panel.locator('[name="shift_end"]').inputValue(),'');
    await panel.locator('button').tap();
    assert.equal(writes.filter(x=>x.path.startsWith('/api/salons/schedule/')).length,0,'Нет выдуманных часов и автосмены');
   }else{
    await page.waitForFunction(()=>document.querySelector('[name="shift_start"]')?.value==='09:15',null,{timeout:1500});
    assert.equal(await panel.locator('[name="shift_end"]').inputValue(),'19:45','Предзаполнены часы организации, не literal и не чужая смена');
   }
   await panel.locator('[name="shift_start"]').fill('09:00');
   await panel.locator('[name="shift_end"]').fill('18:00');
   if(scenario.race)raceChanged=true;
   await panel.getByRole('button',{name:dayOff?'Заменить выходной сменой':'Создать смену',exact:true}).tap();
   if(dayOff){
    assert.equal(writes.filter(x=>x.path.startsWith('/api/salons/schedule/')).length,0,'Первое касание не меняет сохранённый выходной');
    await panel.getByRole('button',{name:'Да, продолжить',exact:true}).tap();
   }
   if(scenario.pendingSave)assert.equal(await panel.locator('[name="shift_city"]').isDisabled(),true,'Во время PUT нельзя сменой города разблокировать повторное создание');
   if(scenario.saveFail||scenario.race||scenario.casRace){
    await page.waitForFunction(()=>/Недостаточно прав|График изменился/.test(document.querySelector('.bk-shift-error')?.textContent||''));
    assert.equal(await page.locator('#addBookingSubmit').isDisabled(),true);
    if(scenario.casRace)assert.deepEqual(writes.filter(x=>x.path==='/api/salons/schedule/m1').map(x=>x.body.items[0].expected),[null]);
    if(scenario.race)assert.equal(writes.filter(x=>x.path.startsWith('/api/salons/schedule/')).length,0,'Конкурирующую смену не перезаписываем');
    assert.equal(await page.locator('#bPhone').inputValue(),'+79001234567');
    console.log(JSON.stringify({scenario,passed:true,safeBlocked:true}));
    continue;
   }
   await page.waitForFunction(()=>document.querySelector('#bSlots')?.textContent.includes('Свободных стартов'));
   const puts=writes.filter(x=>x.path==='/api/salons/schedule/m1');
   assert.equal(puts.length,1);
   assert.deepEqual(puts[0].body,{items:[{work_date:'2027-02-04',start_time:'09:00',end_time:'18:00',city:'Каспийск',is_day_off:false,expected:dayOff?{is_day_off:true,start_time:null,end_time:null,city:null}:null}]});
   assert.equal(await page.locator('.bk-svc-duration').inputValue(),'83','Выбранная услуга не потеряна');
   assert.equal(await page.locator('#bDate').inputValue(),'2027-02-04');
   assert.equal(await page.locator('#addBookingBlock').isVisible(),true);
   assert.equal(await page.locator('#bPhone').inputValue(),'+79001234567');
   assert.equal(await page.locator('#bFirstName').inputValue(),'Тестовый клиент');
   assert.equal(await page.locator('.bk-svc-price').inputValue(),'1234');
   assert.equal(await page.locator('#bCity').inputValue(),'Каспийск','Город согласованной смены перенесён в запись');
   assert.ok(readback>=1,'Смена прочитана после PUT');
   await page.locator('#addBookingTabs [data-mode="block"]').tap();
   assert.equal(await page.locator('#bTime option[value]:not([value=""])').count(),288,'Занять время можно без рабочей смены');
   assert.equal(await page.locator('#bPhone').evaluate(el=>el.required),false,'Скрытый телефон не блокирует вкладку');
   assert.equal(await page.locator('#addBookingSubmit').isDisabled(),false);
   await page.locator('#bTime').selectOption('10:00');
   const blockRequest=page.waitForRequest(request=>new URL(request.url()).pathname==='/api/bookings/blocks'&&request.method()==='POST');
   await page.locator('#addBookingSubmit').tap();
   assert.equal((await blockRequest).postDataJSON().starts_at,'2027-02-04T10:00:00+03:00');
   assert.deepEqual(errors,[]);
   console.log(JSON.stringify({width,dayOff,passed:true,explicitSingleDay:true}));
  }catch(error){failures.push({width,error:error.stack});console.error('FAIL',width,error.message);}
  finally{await page.close();}
 }
}finally{await browser.close();}
assert.deepEqual(failures,[]);