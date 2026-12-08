// Реальный локальный QA: UI → HTTP → PostgreSQL → запись клиента. Прод недоступен.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const base=process.env.SAMAYA_QA_URL;
assert.equal(base,'http://127.0.0.1:56300');
const dbUrl=process.env.SAMAYA_QA_DATABASE_URL;
assert.equal(new URL(dbUrl).hostname,'127.0.0.1');
assert.equal(new URL(dbUrl).port,'55436');
const auth=JSON.parse(await readFile(process.env.SAMAYA_QA_AUTH_FILE,'utf8'));
// QA-фикстура хранит только локальный секрет; токен прежних прогонов мог истечь.
const {SignJWT}=await import('../../salon-service/node_modules/jose/dist/node/esm/index.js');
auth.token=await new SignJWT({company_id:auth.user.company_id,role:auth.user.role,type:'access'})
 .setProtectedHeader({alg:'HS256'}).setSubject(auth.user.id).setIssuedAt().setExpirationTime('1h')
 .sign(new TextEncoder().encode(auth.secret));
const {default:pg}=await import('../../salon-service/node_modules/pg/lib/index.js');
const pool=new pg.Pool({connectionString:dbUrl});
const {chromium}=await import(process.env.SAMAYA_PLAYWRIGHT_PATH||'playwright');
const browser=await chromium.launch({channel:'chrome',headless:true});
const headers={Authorization:`Bearer ${auth.token}`};
const company=auth.ids.company;
const old=(await pool.query('SELECT default_open::text,default_close::text FROM salons.company_profile WHERE company_id=$1',[company])).rows[0];
try {
 await pool.query("INSERT INTO salons.company_profile(company_id,default_open,default_close) VALUES ($1,'09:15','19:45') ON CONFLICT(company_id) DO UPDATE SET default_open='09:15',default_close='19:45'",[company]);
 for(const [width,city,master,date] of [[393,'Каспийск',auth.ids.master_kaspiysk,'2027-03-10'],[1280,'Москва',auth.ids.master_moscow,'2027-03-11']]){
  const page=await browser.newPage({viewport:{width,height:900},hasTouch:true,isMobile:width<768,timezoneId:'Europe/Moscow'});
  let bookingId,shiftId;
  const errors=[],puts=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('dialog',d=>{errors.push('native '+d.type());d.dismiss();});
  page.on('request',r=>{if(r.method()==='PUT'&&r.url().includes('/api/salons/schedule/'))puts.push(r.postDataJSON());});
  const schedule=base+`/api/salons/schedule/${master}?from=${date}&to=${date}`;
  try {
   const before=await page.request.get(schedule,{headers});assert.equal(before.status(),200);
   assert.deepEqual((await before.json()).items,[],'Тест не меняет существующие смены');
   assert.equal((await page.request.get(base+`/api/salons/schedule/organization-hours?date=${date}&city=${encodeURIComponent(city)}`)).status(),401);
   const client=await (await page.request.get(base+'/api/clients/'+auth.ids.client_amina,{headers})).json();
   await page.addInitScript(({token,user})=>{localStorage.setItem('access_token',token);localStorage.setItem('user',JSON.stringify(user));},{token:auth.token,user:auth.user});
   await page.goto(base+'/#journal');
   await page.waitForFunction(()=>document.querySelector('#bMaster option[value]'));
   await page.locator(width<768?'#journalFab':'#addBookingToggle').tap();
   await page.locator('#bMaster').selectOption(master);
   await page.locator('#bDate').fill(date);await page.locator('#bDate').dispatchEvent('change');
   await page.locator('.bk-combo-trigger').tap();
   await page.locator(`.bk-combo-opt[data-service-id="${auth.ids.service90}"]`).tap();
   await page.locator('#bClientSearch').fill(client.phone);
   await page.locator('#bClientSuggest .client-suggest-item').first().tap();
   await page.locator('#bClientSelected').waitFor({state:'visible'});
   const selected=(await page.locator('#bClientSelected').innerText()).split('\n').slice(0,2);
   await page.locator('.bk-svc-price').fill('1234');
   await page.locator('.bk-svc-duration + .duration-trigger').tap();
   await page.locator('.duration-picker [data-minutes="85"]').tap();
   await page.locator('.duration-picker [data-duration-apply]').tap();
   const panel=page.locator('.bk-schedule-setup');await panel.waitFor({state:'visible'});
   assert.equal(await panel.locator('[name="shift_city"]').inputValue(),'');
   assert.equal(puts.length,0);
   await panel.locator('button').tap();assert.equal(puts.length,0);
   assert.deepEqual((await (await page.request.get(schedule,{headers})).json()).items,[]);
   await panel.locator('[name="shift_city"]').selectOption(city);
   await page.waitForFunction(()=>document.querySelector('[name="shift_start"]')?.value==='09:15');
   assert.equal(await panel.locator('[name="shift_end"]').inputValue(),'19:45');
   const saved=page.waitForResponse(r=>r.request().method()==='PUT'&&r.url().includes('/api/salons/schedule/'));
   await panel.locator('button').tap();assert.equal((await saved).status(),200);
   const shifts=(await (await page.request.get(schedule,{headers})).json()).items;
   assert.equal(shifts.length,1);shiftId=shifts[0].id;
   assert.equal(shifts[0].city,city);assert.equal(shifts[0].start_time,'09:15:00');assert.equal(shifts[0].end_time,'19:45:00');
   assert.equal(puts.length,1);assert.deepEqual(puts[0],{items:[{work_date:date,start_time:'09:15',end_time:'19:45',city,is_day_off:false,expected:null}]});
   await page.waitForFunction(()=>document.querySelector('#bSlots')?.textContent.includes('Свободных стартов'));
   assert.equal(await page.locator('#bCity').inputValue(),city);
   assert.deepEqual((await page.locator('#bClientSelected').innerText()).split('\n').slice(0,2),selected);
   assert.equal(await page.locator('.bk-svc-price').inputValue(),'1234');
   assert.equal(await page.locator('.bk-svc-duration').inputValue(),'85');
   await page.locator('#bTime').selectOption('10:00');
   const created=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/bookings'&&r.request().method()==='POST');
   await page.locator('#addBookingSubmit').tap();const response=await created;
   assert.equal(response.status(),201);bookingId=(await response.json()).id;assert.ok(bookingId);
   const booking=await (await page.request.get(base+'/api/bookings/'+bookingId,{headers})).json();
   assert.equal(booking.client_id,auth.ids.client_amina);assert.equal(booking.city,city);
   assert.equal(booking.total_price,1234);assert.equal(new Date(booking.ends_at)-new Date(booking.starts_at),85*60000);
   const db=(await pool.query('SELECT city,total_price FROM bookings.bookings WHERE id=$1 AND company_id=$2',[bookingId,company])).rows[0];
   assert.equal(db.city,city);assert.equal(Number(db.total_price),1234);
   assert.deepEqual(errors,[]);
   console.log(JSON.stringify({width,city,date,hours:'09:15–19:45',shiftPut:200,expected:null,exactlyOneShift:true,bookingPost:201,clientPreserved:true,price:1234,duration:85,dbReadback:true,unauthorized:401}));
  }finally{
   if(bookingId){
    assert.equal((await page.request.post(base+'/api/bookings/'+bookingId+'/cancel',{headers,data:{}})).status(),200);
    assert.equal((await (await page.request.get(base+'/api/bookings/'+bookingId,{headers})).json()).status,'canceled');
   }
   if(shiftId){await pool.query('DELETE FROM salons.master_schedules WHERE id=$1 AND company_id=$2',[shiftId,company]);assert.equal((await pool.query('SELECT count(*)::int AS n FROM salons.master_schedules WHERE id=$1',[shiftId])).rows[0].n,0);}
   await page.close();
  }
 }
}finally{
 if(old)await pool.query('UPDATE salons.company_profile SET default_open=$2,default_close=$3 WHERE company_id=$1',[company,old.default_open,old.default_close]);
 else await pool.query('DELETE FROM salons.company_profile WHERE company_id=$1',[company]);
 assert.deepEqual((await pool.query('SELECT default_open::text,default_close::text FROM salons.company_profile WHERE company_id=$1',[company])).rows[0],old);
 await browser.close();await pool.end();
}
