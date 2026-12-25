// Локальная диагностика неизменённого release: сеть только synthetic fixtures.
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir,readdir,cp} from 'node:fs/promises';
const root=new URL('../',import.meta.url).pathname.replace(/\/$/,'');
const out='/Users/bagamedovyusup/.hermes/cache/scratch/samaya-schedule-recheck-built';
const {chromium}=await import(process.env.SAMAYA_PLAYWRIGHT_PATH || 'playwright');
const esbuild=await import(root+'/node_modules/esbuild/lib/main.js');
await mkdir(out,{recursive:true});
const entries=['app.js','widget.js','scenario-settings.css','tokens.css','style.css','patch.css','widget.css','journal.css'];
await esbuild.build({entryPoints:entries.map(x=>root+'/src/'+x),bundle:true,minify:false,sourcemap:true,format:'iife',target:'es2020',outdir:out});
for(const f of await readdir(root+'/src',{withFileTypes:true}))if(f.isFile()&&!entries.includes(f.name))await cp(root+'/src/'+f.name,out+'/'+f.name);
const browser=await chromium.launch({channel:'chrome',headless:true});
const results=[];
const masters=['m1','m2'].map(id=>({id,display_name:'Синтетический '+id,position:'Врач',is_active:true,provides_services:true}));
const service={id:'s1',name:'Термолифтинг',duration_minutes:30,price:10000,is_active:true};
try {
 const cases=['existing-future','existing-backdate','missing','helper-put-readback','day-off-to-shift','day-off-cas','day-off-no-permission','day-off-other-city','external-shift-refresh','http-error','json-error','schedule-http','schedule-json','late-context','late-schedule','reopen'].filter(x=>!process.env.SAMAYA_SHIFT_CASES||process.env.SAMAYA_SHIFT_CASES.split(',').includes(x));
 assert(cases.length,'No matching shift cases');
 for(const scenario of cases) {
  const page=await browser.newPage({viewport:{width:Number(process.env.SAMAYA_SHIFT_WIDTH||1280),height:1000},timezoneId:'Europe/Moscow'});
  page.setDefaultTimeout(5000);
  await page.clock.install({time:new Date('2026-12-16T11:39:00Z')});
  const offCase = scenario.startsWith('day-off-');
  const offSnapshot = { is_day_off:true, city: scenario==='day-off-other-city' ? 'Москва' : 'Каспийск', start_time:null, end_time:null };
  let exists=!['missing','helper-put-readback','external-shift-refresh','reopen','schedule-http','schedule-json'].includes(scenario),fail='',delay=false,release,held,delaySchedule=false,releaseSchedule,scheduleHeldResolve;
  if (offCase) exists=false;
  const requests=[],errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('dialog',d=>{errors.push('native '+d.type());void d.dismiss();});
  await page.route('**/*',async route=>{
   const req=route.request(),u=new URL(req.url());
   if(u.hostname!=='samaya.test')return route.abort();
   if(!u.pathname.startsWith('/api/')){
    const file=u.pathname==='/'?'index.html':u.pathname.slice(1);
    try{return await route.fulfill({body:await readFile(out+'/'+file),contentType:file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':file.endsWith('.html')?'text/html':'image/png'});}catch{return route.fulfill({status:404,body:''});}
   }
   const entry={path:u.pathname,method:req.method(),query:Object.fromEntries(u.searchParams),status:200};requests.push(entry);
   const date=u.searchParams.get('date')||u.searchParams.get('from')||'2027-02-04';
   if(req.method()==='OPTIONS')return route.fulfill({status:204,body:''});
   if(req.method()!=='GET'){
    entry.body=req.postDataJSON();
    assert.equal(req.method(),'PUT','Помощник смены использует PUT, не POST');
    assert.match(u.pathname,/^\/api\/salons\/schedule\/m[12]$/);
    if(scenario==='day-off-cas') return route.fulfill({status:409,json:{code:'SCHEDULE_CHANGED',error:'График изменился'}});
    exists=true;return route.fulfill({json:{updated:1}});
   }
   if(u.pathname==='/api/salons/masters')return route.fulfill({json:{items:masters}});
   if(u.pathname==='/api/salons/services')return route.fulfill({json:{items:[service]}});
   if(u.pathname==='/api/salons/schedule/organization-hours')return route.fulfill({json:{date,city:u.searchParams.get('city'),status:'open',start_time:'09:00',end_time:'18:00',source:'company_profile.daily'}});
   if(/\/bookings\/(staff-slots|slots)$/.test(u.pathname)){
    const body={items:exists?[{starts_at:date+'T09:00:00Z'}]:[],meta:{timezone:'Europe/Moscow',schedule:exists?{start_time:'09:00:00',end_time:'18:00:00'}:'day_off_or_missing'}};
    if(delay){held=entry;await new Promise(r=>{release.push(r);});entry.released=true;return route.fulfill({json:{items:[],meta:{schedule:'day_off_or_missing'}}});}
    if(fail==='http'){entry.status=503;return route.fulfill({status:503,json:{error:'fixture'}});}
    if(fail==='json')return route.fulfill({contentType:'application/json',body:'{broken'});
    return route.fulfill({json:body});
   }
   if(/^\/api\/salons\/schedule\/m[12]$/.test(u.pathname)){
    if(scenario==='schedule-http'){entry.status=503;return route.fulfill({status:503,json:{error:'fixture'}});}
    if(scenario==='schedule-json')return route.fulfill({contentType:'application/json',body:'{broken'});
    if(delaySchedule){delaySchedule=false;await new Promise(r=>{releaseSchedule=r;scheduleHeldResolve();});return route.fulfill({json:{items:[]}});}
    return route.fulfill({json:{items:exists?[{work_date:date,is_day_off:false,start_time:'09:00:00',end_time:'18:00:00',city:'Каспийск'}]:offCase?[{work_date:date,...offSnapshot}]:[]}});
   }
   return route.fulfill({json:{items:[]}});
  });
  await page.addInitScript(({backdate,canEdit})=>{
   localStorage.setItem('access_token','e30.'+btoa(JSON.stringify({role:'admin',company_id:'synthetic-company',permissions:{'bookings.view':true,'bookings.add':true,'bookings.backdate':backdate,'schedule.view':true,'schedule.edit':canEdit},exp:4102444800}))+'.test');
   localStorage.setItem('journalMode','list');localStorage.setItem('user',JSON.stringify({id:'u1',role:'admin',full_name:'Тест'}));
  },{backdate:scenario==='existing-backdate',canEdit:scenario!=='day-off-no-permission'});
  const change=async(selector,value)=>page.locator(selector).evaluate((el,v)=>{if(v!==null)el.value=v;el.dispatchEvent(new Event('change',{bubbles:true}));},value??null);
  const state=()=>page.evaluate(()=>({hint:document.querySelector('#bAvailabilityHint').textContent,slots:document.querySelector('#bSlots').textContent,time:document.querySelector('#bTime').value,disabled:document.querySelector('#addBookingSubmit').disabled,panel:!!document.querySelector('.bk-schedule-setup')}));
  await page.goto('http://samaya.test/#journal');
  await page.waitForFunction(()=>document.querySelector('#bMaster option[value="m1"]'));
  async function open(){
   const opener=await page.locator('#addBookingToggle').isVisible()?page.locator('#addBookingToggle'):page.locator('#journalFab');
   await opener.click();
   await change('#bMaster','m1');await change('#bDate',scenario==='existing-backdate'?'2026-12-16':'2027-02-04');await change('#bCity','Каспийск');
   await page.locator('#bTime').evaluate(el=>el.dataset.preferred='12:00');
   await page.locator('.bk-combo-trigger').click();await page.locator('.bk-combo-opt[data-service-id="s1"]').click();
  }
  await open();
  if(exists){await page.waitForFunction(()=>document.querySelector('#bTime').value==='12:00');assert.equal((await state()).disabled,false);}
  else if(scenario.startsWith('schedule-')){await page.waitForFunction(()=>document.querySelector('#bSlots').textContent.includes('Не удалось проверить график'));assert.equal((await state()).panel,false);}
  else if(['day-off-no-permission','day-off-other-city'].includes(scenario)){
   await page.locator('#bScheduleRecheck').waitFor({state:'visible'});assert.equal((await state()).panel,false);
   assert.equal(requests.filter(x=>!['GET','OPTIONS'].includes(x.method)).length,0);
  } else{await page.locator('.bk-schedule-setup').waitFor({state:'visible'});}
  let before=await state();
  if(scenario==='helper-put-readback'){
   await page.locator('[name="shift_city"]').selectOption('Каспийск');await page.waitForFunction(()=>document.querySelector('[name="shift_start"]').value==='09:00');
   await page.locator('.bk-schedule-setup button').click();await page.waitForFunction(()=>document.querySelector('#bTime').value==='12:00');
   assert.equal((await state()).disabled,false);assert.equal(requests.filter(x=>x.method==='PUT').length,1);assert.equal(requests.find(x=>x.method==='PUT').body.items[0].expected,null);
  }
  if(['day-off-to-shift','day-off-cas'].includes(scenario)){
   assert.match(before.slots,/выходной/i);
   await page.locator('#bClientSearch').fill('Клиент проверки');
   await page.locator('[name="shift_city"]').selectOption('Каспийск');
   await page.waitForFunction(()=>document.querySelector('[name="shift_start"]').value==='09:00');
   await page.getByRole('button',{name:'Заменить выходной сменой'}).click();
   assert.equal(requests.filter(x=>x.method==='PUT').length,0,'Первый клик только показывает подтверждение');
   await page.getByRole('button',{name:'Да, продолжить'}).click();
   if(scenario==='day-off-to-shift') {
    await page.waitForFunction(()=>document.querySelector('#bTime').value==='12:00');
    const putIndex=requests.findIndex(x=>x.method==='PUT');
    assert.ok(putIndex >= 0);
    const afterPut=requests.slice(putIndex+1);
    assert.match(afterPut[0].path,/schedule\/m1$/);
    assert.match(afterPut[1].path,/bookings\/(staff-slots|slots)$/);
    assert.equal((await state()).disabled,false);
   } else {
    await page.locator('.bk-shift-error').getByText(/График изменился/).waitFor();
    assert.equal((await state()).disabled,true);
   }
   assert.equal(await page.locator('#bClientSearch').inputValue(),'Клиент проверки');
   assert.match(await page.locator('.bk-combo-trigger').innerText(),/Термолифтинг/);
   const mutations=requests.filter(x=>!['GET','OPTIONS'].includes(x.method));
   assert.equal(mutations.length,1);
   assert.deepEqual(mutations[0].body.items,[{work_date:'2027-02-04',start_time:'09:00',end_time:'18:00',city:'Каспийск',is_day_off:false,expected:offSnapshot}]);
  }
  if(scenario==='external-shift-refresh'){
   exists=true;assert.equal((await state()).panel,true,'Внешняя смена сама не обновляет открытую форму');
   assert.equal(await page.locator('#bScheduleRecheck').count(),1,'Открытая форма должна позволять перечитать внешний график без смены даты');
   await page.locator('#bScheduleRecheck').click();await page.waitForFunction(()=>document.querySelector('#bTime').value==='12:00');assert.equal((await state()).panel,false);
   assert.equal(requests.filter(x=>x.method==='PUT').length,0,'Повторная проверка не создаёт и не изменяет смену');
  }
  if(scenario==='http-error'||scenario==='json-error'){
   fail=scenario==='http-error'?'http':'json';await change('#bDate');
   await page.waitForFunction(()=>document.querySelector('#bSlots').textContent.includes('Не удалось')||document.querySelector('#bSlots').textContent.includes('Свободных окон'));
   assert.equal((await state()).disabled,true);
  }
  if(scenario==='late-context')for(const [selector,other,original] of [['#bCity','Москва','Каспийск'],['#bDate','2027-02-05','2027-02-04'],['#bMaster','m2','m1']]){
   delay=true;release=[];const heldRequest=page.waitForRequest(r=>/bookings\/(staff-slots|slots)/.test(r.url()));await change(selector,other);
   assert.equal((await state()).disabled,true);
   await heldRequest;
   assert.ok(release.length,'Запрос удержан');delay=false;await change(selector,original);await page.waitForFunction(()=>document.querySelector('#bTime').value==='12:00');
   const lateResponse=page.waitForResponse(r=>/bookings\/(staff-slots|slots)/.test(r.url()));release.forEach(r=>r());await lateResponse;await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
   assert.equal((await state()).disabled,false);assert.equal((await state()).panel,false);
  }
  if(scenario==='late-schedule'){
   exists=false;delaySchedule=true;
   const pendingSchedule=new Promise(r=>scheduleHeldResolve=r);
   await change('#bDate','2027-02-05');await pendingSchedule;assert.ok(releaseSchedule);
   exists=true;await change('#bDate','2027-02-04');await page.waitForFunction(()=>document.querySelector('#bTime').value==='12:00');
   const lateSchedule=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/salons/schedule/m1');releaseSchedule();await lateSchedule;await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
   assert.equal((await state()).panel,false);assert.equal((await state()).disabled,false);
  }
  if(scenario==='reopen'){
   await page.locator('#addBookingCancel').click();exists=true;await open();await page.waitForFunction(()=>document.querySelector('#bTime').value==='12:00');assert.equal((await state()).disabled,false);
  }
  assert.deepEqual(errors,[],'Нет undefined DOM / native dialogs');
  results.push({scenario,before,after:await state(),requests,errors});
  console.log(JSON.stringify({scenario,before,after:await state(),errors}));await page.close();
 }
}finally{await browser.close();await writeFile('/Users/bagamedovyusup/.hermes/cache/scratch/samaya-schedule-recheck-results.json',JSON.stringify(results,null,2));}
const missing=results.find(x=>x.scenario==='missing');
if(missing) assert.doesNotMatch(missing.after.hint,/Проверяем смену/,'RED: успешный пустой schedule GET завершён, панель видна; hint не должен говорить о pending');