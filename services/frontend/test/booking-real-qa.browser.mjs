// Только отдельный локальный QA; не запускается против боевого сервера.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const base=process.env.SAMAYA_QA_URL;
assert.equal(base,'http://127.0.0.1:56300','Нужен явный адрес изолированного QA');
assert.ok(process.env.SAMAYA_QA_AUTH_FILE,'Нужен файл отдельной QA-учётки');
const auth=JSON.parse(await readFile(process.env.SAMAYA_QA_AUTH_FILE,'utf8'));
const {chromium}=await import(process.env.SAMAYA_PLAYWRIGHT_PATH||'playwright');
const browser=await chromium.launch({channel:'chrome',headless:true});
const headers={Authorization:`Bearer ${auth.token}`};
try {
 for(const width of [393,1280]){
  const page=await browser.newPage({viewport:{width,height:852},hasTouch:true,isMobile:width<768});
  let blockId;
  try {
   await page.addInitScript(({token,user})=>{localStorage.setItem('access_token',token);localStorage.setItem('user',JSON.stringify(user));},{token:auth.token,user:auth.user});
   await page.goto(base+'/#journal');
   await page.waitForFunction(()=>document.querySelector('#bMaster option[value]'));
   await page.locator(await page.locator('#addBookingToggle').isVisible()?'#addBookingToggle':'#journalFab').tap();
   await page.locator('#bMaster').selectOption(auth.ids.master_kaspiysk);
   await page.locator('#bDate').fill('2027-02-04');
   await page.locator('#bDate').dispatchEvent('change');
   await page.locator('#addBookingTabs [data-mode="block"]').tap();
   await page.locator('#bTime').selectOption('10:05');
   await page.locator('#bBlockReason').fill('QA duration-picker empty-block regression');
   assert.equal(await page.locator('#bPhone').inputValue(),'');
   assert.equal(await page.locator('.bk-svc-duration').inputValue(),'0');
   assert.equal(await page.locator('#addBookingForm').evaluate(form=>form.checkValidity()),true);
   const responsePromise=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/bookings/blocks'&&response.request().method()==='POST');
   await page.locator('#addBookingSubmit').tap();
   const response=await responsePromise;
   assert.equal(response.status(),201);
   const block=await response.json();blockId=block.id;assert.ok(blockId);
   const list=await page.request.get(base+'/api/bookings/blocks?from=2027-02-04&to=2027-02-04&master_id='+auth.ids.master_kaspiysk,{headers});
   assert.equal(list.status(),200);
   const actual=(await list.json()).items.find(item=>item.id===blockId);
   assert.ok(actual,'Созданный блок прочитан обратно из реального API');
   assert.equal(actual.starts_at,'2027-02-04T07:05:00.000Z');
   console.log(JSON.stringify({width,emptyBlock:true,formValid:true,status:response.status(),readback:true}));
  }finally{
   if(blockId){
    const deleted=await page.request.delete(base+'/api/bookings/blocks/'+blockId,{headers});assert.equal(deleted.status(),204);
    const list=await page.request.get(base+'/api/bookings/blocks?from=2027-02-04&to=2027-02-04',{headers});
    assert.ok(!(await list.json()).items.some(item=>item.id===blockId),'Тестовый блок удалён и отсутствие подтверждено');
    console.log(JSON.stringify({width,cleanupVerified:true}));
   }
   await page.close();
  }
 }
 // Дату 08.12 выделили для QA: не меняем существующие смены 06/07.
 const page=await browser.newPage({viewport:{width:393,height:852},hasTouch:true,isMobile:true});
 let bookingId;
 try {
  await page.addInitScript(({token,user})=>{localStorage.setItem('access_token',token);localStorage.setItem('user',JSON.stringify(user));},{token:auth.token,user:auth.user});
  const scheduleUrl=base+'/api/salons/schedule/'+auth.ids.master_kaspiysk+'?from=2026-12-08&to=2026-12-08';
  const before=await page.request.get(scheduleUrl,{headers});assert.equal(before.status(),200);
  const shifts=(await before.json()).items;
  const shouldCreate = shifts.length === 0;
  if (!shouldCreate) assert.ok(shifts.length === 1 && shifts[0].city === 'Каспийск' && shifts[0].start_time.slice(0,5) === '09:00' && shifts[0].end_time.slice(0,5) === '18:00', 'Повторный прогон не изменяет существующую смену');
  const clientResponse=await page.request.get(base+'/api/clients/'+auth.ids.client_amina,{headers});
  const client=await clientResponse.json();assert.ok(client.phone);
  let shiftPuts=0;
  page.on('request',request=>{if(request.method()==='PUT'&&request.url().includes('/api/salons/schedule/'))shiftPuts++;});
  await page.goto(base+'/#journal');
  await page.waitForFunction(()=>document.querySelector('#bMaster option[value]'));
  await page.locator('#journalFab').tap();
  await page.locator('#bMaster').selectOption(auth.ids.master_kaspiysk);
  await page.locator('#bDate').fill('2026-12-08');await page.locator('#bDate').dispatchEvent('change');
  await page.locator('#bCity').selectOption('Каспийск');
  await page.locator('.bk-combo-trigger').tap();
  await page.locator('.bk-combo-opt[data-service-id="'+auth.ids.service90+'"]').tap();
  await page.locator('#bClientSearch').fill(client.phone);
  await page.locator('#bClientSuggest .client-suggest-item').first().tap();
  await page.locator('#bClientSelected').waitFor({state:'visible'});
  const selectedClient=(await page.locator('#bClientSelected').innerText()).split('\n').slice(0,2);
  await page.locator('.bk-svc-price').fill('1234');
  await page.locator('.bk-svc-duration + .duration-trigger').tap();
  await page.locator('.duration-picker [data-minutes="85"]').tap();
  await page.locator('.duration-picker [data-duration-apply]').tap();
  if (shouldCreate) {
  const panel=page.locator('.bk-schedule-setup');await panel.waitFor({state:'visible'});
  assert.equal(shiftPuts,0);
  assert.equal(await page.locator('#addBookingSubmit').isDisabled(),true);
  assert.equal(await panel.locator('[name="shift_city"]').inputValue(),'Каспийск');
  await panel.locator('[name="shift_start"]').fill('09:00');
  await panel.locator('[name="shift_end"]').fill('18:00');
  const shiftResponse=page.waitForResponse(response=>response.request().method()==='PUT'&&response.url().includes('/api/salons/schedule/'));
  await panel.getByRole('button',{name:'Создать смену',exact:true}).tap();
  assert.equal((await shiftResponse).status(),200);
  }
  await page.waitForFunction(()=>document.querySelector('#bSlots')?.textContent.includes('Свободных стартов'));
  const actualShifts=(await (await page.request.get(scheduleUrl,{headers})).json()).items;
  assert.equal(actualShifts.length,1);assert.equal(actualShifts[0].city,'Каспийск');
  assert.equal(actualShifts[0].start_time.slice(0,5),'09:00');assert.equal(actualShifts[0].end_time.slice(0,5),'18:00');
  assert.equal(shiftPuts,shouldCreate?1:0);
  assert.deepEqual((await page.locator('#bClientSelected').innerText()).split('\n').slice(0,2),selectedClient);
  assert.equal(await page.locator('.bk-svc-price').inputValue(),'1234');
  assert.equal(await page.locator('.bk-svc-duration').inputValue(),'85');
  await page.locator('#bTime').selectOption('10:00');
  const bookingResponse=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/bookings'&&response.request().method()==='POST');
  await page.locator('#addBookingSubmit').tap();
  const created=await bookingResponse;assert.equal(created.status(),201);
  const booking=await created.json();bookingId=booking.id;assert.ok(bookingId);
  const readback=await page.request.get(base+'/api/bookings/'+bookingId,{headers});assert.equal(readback.status(),200);
  const actual=await readback.json();assert.equal(actual.id,bookingId);
  assert.equal(new Date(actual.ends_at)-new Date(actual.starts_at),85*60_000);
  assert.equal(actual.city,'Каспийск');
  console.log(JSON.stringify({width:393,quickShift:true,date:'2026-12-08',explicitPut:shiftPuts,clientPreserved:true,duration:85,price:1234,bookingStatus:created.status(),readback:true}));
 }finally{
  if(bookingId){
   const canceled=await page.request.post(base+'/api/bookings/'+bookingId+'/cancel',{headers,data:{}});assert.equal(canceled.status(),200);
   const actual=await (await page.request.get(base+'/api/bookings/'+bookingId,{headers})).json();assert.equal(actual.status,'canceled');
   console.log(JSON.stringify({bookingCleanupVerified:true}));
  }
  await page.close();
 }
}finally{await browser.close();}
