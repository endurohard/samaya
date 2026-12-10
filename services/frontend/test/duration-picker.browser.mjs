// Проверяем настоящий собранный UI касаниями; сеть изолирована API-фикстурами.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const {chromium}=await import(process.env.SAMAYA_PLAYWRIGHT_PATH || 'playwright');
const browser=await chromium.launch({channel:'chrome',headless:true});
const dist=new URL('../dist/',import.meta.url).pathname;
const service={id:'s1',name:'Тестовая процедура',duration_minutes:83,price:1000,is_active:true};
const masters=[{id:'m1',display_name:'Тестовый врач',position:'Врач-косметолог',is_active:true,provides_services:true}];
const failures=[];
try {
 for(const width of [320,393,768,1280]) {
  const page=await browser.newPage({viewport:{width,height:852},hasTouch:true,isMobile:width<768});
  const errors=[],slots=[],writes=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('dialog',dialog=>{errors.push('Запрещённый native dialog: '+dialog.type());dialog.dismiss();});
  await page.route('**/*',async route=>{
   const request=route.request(),u=new URL(request.url());
   if(u.hostname!=='samaya.test')return route.abort();
   if(u.pathname.startsWith('/api/')) {
    if(request.method()!=='GET')writes.push({path:u.pathname,body:request.postDataJSON()});
    if(['/api/bookings/slots','/api/bookings/staff-slots'].includes(u.pathname))slots.push(JSON.parse(u.searchParams.get('duration_overrides')||'{}'));
    const data=u.pathname==='/api/salons/masters'?{items:masters}
     :u.pathname==='/api/salons/services'?{items:[service]}
     :['/api/bookings/slots','/api/bookings/staff-slots'].includes(u.pathname)?{items:[{starts_at:'2026-12-10T07:00:00Z'}],meta:{timezone:'Europe/Moscow'}}:{items:[]};
    return route.fulfill({json:data});
   }
   const file=u.pathname==='/'?'index.html':u.pathname.slice(1);
   try {const body=await readFile(dist+file);await route.fulfill({body,contentType:file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':file.endsWith('.html')?'text/html':'image/png'});}catch{await route.fulfill({status:404,body:''});}
  });
  await page.addInitScript(()=>{
   localStorage.setItem('access_token','e30.'+btoa(JSON.stringify({role:'owner',exp:4102444800}))+'.test');
   localStorage.setItem('user',JSON.stringify({id:'u1',role:'owner',full_name:'Тест'}));
  });
  try {
   await page.goto('http://samaya.test/#journal');
   await page.waitForFunction(()=>document.querySelector('#bMaster option[value="m1"]'));
   await page.locator(await page.locator('#addBookingToggle').isVisible()?'#addBookingToggle':'#journalFab').tap();
   await page.locator('#bCity').selectOption('Каспийск');
   await page.locator('.bk-combo-trigger').tap();
   await page.locator('.bk-combo-opt[data-service-id="s1"]').tap();
   await page.locator('#bDate').fill('2026-12-10');
   await page.locator('#bDate').dispatchEvent('change');
   await page.locator('.bk-svc-duration + .duration-trigger').tap();
   const dialog=page.locator('.duration-picker [role="dialog"]');
   await dialog.waitFor({state:'visible',timeout:2000});
   const rect=await dialog.boundingBox();
   assert.ok(rect.x>=0&&rect.x+rect.width<=width+1&&rect.y>=0&&rect.y+rect.height<=853,'Модалка не обрезается экраном');
   assert.equal(await dialog.locator('[data-minutes]').count(),288);
   await dialog.locator('[data-minutes="85"]').tap();
   assert.equal(await dialog.locator('[data-minutes="85"]').getAttribute('aria-checked'),'true');
   assert.match(await dialog.locator('[data-minutes="85"]').innerText(),/1ч 25мин/);
   await dialog.getByRole('button',{name:'Отмена',exact:true}).tap();
   assert.equal(await page.locator('.bk-svc-duration').inputValue(),'83','Отмена не округляет legacy-значение');
   assert.equal(await page.locator('.bk-svc-duration + .duration-trigger').evaluate(el=>el===document.activeElement),true);
   await page.locator('.bk-svc-duration + .duration-trigger').tap();
   await dialog.locator('[data-minutes="85"]').tap();
   await dialog.getByRole('button',{name:'Применить',exact:true}).tap();
   assert.equal(await page.locator('.bk-svc-duration').inputValue(),'85');
   assert.match(await page.locator('.bk-svc-duration + .duration-trigger').innerText(),/1ч 25мин/);
   await page.waitForFunction(()=>document.querySelector('#bSlots')?.textContent.includes('1ч 25мин'));
   assert.ok(slots.some(x=>x.s1===85),'Слоты запрошены с duration_overrides=85');
   await page.locator('.bk-svc-duration + .duration-trigger').tap();
   await page.keyboard.press('Escape');
   assert.equal(await page.locator('#addBookingBlock').isVisible(),true,'Escape закрывает только вложенное окно');
   assert.equal(await dialog.count(),0);
   await page.keyboard.press('Enter');
   await dialog.waitFor({state:'visible'});
   await page.keyboard.press('End');
   assert.equal(await dialog.locator('[data-minutes="1440"]').getAttribute('aria-checked'),'true');
   await page.keyboard.press('Home');
   assert.equal(await dialog.locator('[data-minutes="5"]').getAttribute('aria-checked'),'true');
   await page.keyboard.press('Shift+Tab');
   assert.equal(await dialog.locator('[data-duration-apply]').evaluate(el=>el===document.activeElement),true,'Фокус не уходит из picker');
   await page.keyboard.press('Escape');
   assert.equal(await page.locator('.bk-svc-duration').inputValue(),'85','Escape не применяет черновик');
   await page.locator('#bPhone').fill('+79001234567');
   await page.locator('#bTime').selectOption('10:00');
   const bookingRequest=page.waitForRequest(request=>new URL(request.url()).pathname==='/api/bookings'&&request.method()==='POST');
   await page.locator('#addBookingSubmit').tap();
   assert.equal((await bookingRequest).postDataJSON().duration_overrides.s1,85,'Число из svcRows доходит до create');

   await page.goto('http://samaya.test/#services');
   await page.waitForLoadState('networkidle');
   await page.locator('[data-svc-id="s1"] .row-name').tap();
   await page.locator('#svcEditDurationTrigger').tap();
   await dialog.locator('[data-minutes="85"]').tap();
   await dialog.getByRole('button',{name:'Отмена',exact:true}).tap();
   assert.equal(await page.locator('#svcEditDuration').inputValue(),'83');
   await page.locator('#svcEditDurationTrigger').tap();
   assert.equal(await dialog.locator('[data-minutes]').count(),96,'Предел каталога — 480');
   await dialog.locator('[data-minutes="85"]').tap();
   await dialog.getByRole('button',{name:'Применить',exact:true}).tap();
   assert.equal(await page.locator('#svcEditForm').evaluate(form=>new FormData(form).get('duration_minutes')),'85');
   const editRequest=page.waitForRequest(request=>new URL(request.url()).pathname==='/api/salons/services/s1'&&request.method()==='PATCH');
   await page.locator('#svcEditForm button[type="submit"]').tap();
   assert.equal((await editRequest).postDataJSON().duration_minutes,85);
   await page.locator('#svcEditBackdrop').waitFor({state:'hidden'});
   await page.locator('#addServiceToggle').tap();
   await page.locator('#svcName').fill('Новая процедура');
   await page.locator('#svcPrice').fill('1000');
   await page.locator('#svcDurationTrigger').tap();
   await dialog.locator('[data-minutes="480"]').tap();
   assert.ok(await dialog.locator('.duration-options').evaluate(el=>el.scrollTop)>0,'Последний вариант доступен прокруткой');
   await dialog.getByRole('button',{name:'Отмена',exact:true}).tap();
   assert.equal(await page.locator('#svcDuration').inputValue(),'');
   await page.locator('#svcDurationTrigger').tap();
   await dialog.locator('[data-minutes="85"]').tap();
   await dialog.getByRole('button',{name:'Применить',exact:true}).tap();
   assert.equal(await page.locator('#addServiceForm').evaluate(form=>new FormData(form).get('duration_minutes')),'85');
   const createRequest=page.waitForRequest(request=>new URL(request.url()).pathname==='/api/salons/services'&&request.method()==='POST');
   await page.locator('#addServiceForm button[type="submit"]').tap();
   assert.equal((await createRequest).postDataJSON().duration_minutes,85);
   await page.waitForFunction(()=>!document.getElementById('addServiceBlock').open);
   await page.locator('#addServiceToggle').tap();
   assert.equal(await page.locator('#svcDuration').inputValue(),'','Сброс формы очищает длительность');
   assert.match(await page.locator('#svcDurationTrigger').innerText(),/Выбрать время/);
   assert.deepEqual(errors,[]);
   console.log(JSON.stringify({width,passed:true,legacyCancel:83,selected:85,slotOverride:85}));
  }catch(error){failures.push({width,error:error.stack});console.error('FAIL',width,error.message);}
  finally{await page.close();}
 }
}finally{await browser.close();}
assert.deepEqual(failures,[]);
