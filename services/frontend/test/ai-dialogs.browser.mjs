// Собранный интерфейс; сеть изолирована, время в Москве уже на сутки впереди.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const {chromium} = await import(process.env.SAMAYA_PLAYWRIGHT_PATH || 'playwright');
const browser = await chromium.launch({channel:'chrome'});
const dist = new URL('../dist/', import.meta.url);
const today = '2026-01-02';
const logoutChecks=[];
try {
 for (const width of [320,393,768,1280,1024]) {
  const page = await browser.newPage({viewport:{width,height:852},hasTouch:true,isMobile:width<=768,timezoneId:'America/Los_Angeles'});
  page.setDefaultTimeout(3000);
  await page.clock.setFixedTime(new Date('2026-01-01T22:00:00Z'));
  let failure=0, hold;
  const errors=[], requests=[], unexpected=[];
  page.on('pageerror', e=>errors.push(e.message));
  const claims={role:width===1280?'owner':'master',permissions:{'ai.view':width!==1024 && width!==1280},exp:4102444800};
  await page.addInitScript(c=>{
   localStorage.setItem('access_token','e30.'+btoa(JSON.stringify(c))+'.test');
   localStorage.setItem('user',JSON.stringify({...c,id:'u1',full_name:'Тест'}));
  },claims);
  await page.route('**/*',async route=>{
   const req=route.request(), u=new URL(req.url());
   if(u.hostname!=='samaya.test') return route.abort();
   if(u.pathname.startsWith('/api/')) {
    if(u.pathname==='/api/auth/login' && req.method()==='POST') {
     const user={id:'u2',role:'master',permissions:{'ai.view':false},exp:4102444800};
     return route.fulfill({json:{user,access_token:'e30.'+btoa(JSON.stringify(user))+'.test'}});
    }
    if(!['GET','OPTIONS'].includes(req.method()) || /threads|chats/.test(u.pathname)) unexpected.push(req.method()+u.pathname);
    if(u.pathname!=='/api/salons/ai/control/dialogs') return route.fulfill({json:{items:[]}});
    requests.push(u.search);
    const {from,to,page}=Object.fromEntries(u.searchParams);
    if(hold) await hold;
    if(failure===500) return route.fulfill({status:500,json:{error:'internal'}});
    if(failure===200) return route.fulfill({json:{from,to,page:1,pageSize:50,users:'<img>',messages:0,days:[{day:'=1+1'}],items:[]}});
    if(from!==to){
     const items=['confirmed','already','unconfirmed','failed','changed','unknown','unknown','unknown','unknown'].map((status,i)=>({
      incoming_status:i===0?'incoming_read':['incoming_unread','incoming_read','incoming_unknown'][i-6]??null,
      incoming_checked_at:i===0||i>=6?'2026-01-01T21:05:00Z':null,
      status,username:i?'test':'<img src=x>',full_name:i?'Мария':'<svg onload=alert(1)>',
      body:i?'Ответ '+i:'<img src=x onerror=alert(1)>'+ 'Я'.repeat(240),msg_type:'text',
      sent_at:'2026-01-01T21:03:00Z',checked_at:status==='unknown'?null:'2026-01-01T21:04:00Z'
     }));
     return route.fulfill({json:{from,to,page:Number(page),pageSize:50,users:3,messages:51,
      days:[{day:'2026-01-01',users:2,messages:45,incoming_unread:1,incoming_read:2,incoming_unknown:3},
       {day:today,users:2,messages:6,incoming_unread:1,incoming_read:0,incoming_unknown:1}],
      items:page==='1'?items:[{...items[1],body:'Последняя страница'}]}});
    }
    return route.fulfill({json:{from,to,page:Number(page),pageSize:50,users:0,messages:0,days:[],items:[]}});
   }
   try {await route.fulfill({path:new URL(u.pathname.slice(1)||'index.html',dist).pathname});}
   catch {await route.fulfill({status:404,body:''});}
  });
  await page.goto('http://samaya.test/#aiassistant');
  const tab=page.locator('#aiSubnav').getByText('Диалоги ассистента',{exact:true});
  const panel=page.locator('#aiTabDialogs');
  assert.deepEqual(requests,[]);
  if(width===1024){
   assert.equal(await tab.isVisible(),false);
   await tab.dispatchEvent('click');
   assert.equal(await panel.evaluate(el=>el.hidden),true);
   assert.deepEqual(requests,[]);
   console.log(width,'без ai.view OK');
   await page.close(); continue;
  }
  await tab.tap();
  await panel.getByText('Instagram Direct',{exact:true}).waitFor();
  await panel.getByText(/Нет ответов/).waitFor();
  assert.deepEqual(requests,[`?from=${today}&to=${today}&page=1`]);
  const button=name=>panel.getByRole('button',{name,exact:true});
  await button('7 дней').tap();
  await panel.getByText('Ответ 1',{exact:true}).waitFor();
  assert.equal(requests.at(-1),'?from=2025-12-27&to=2026-01-02&page=1');
  const text=await panel.innerText();
  for(const part of ['Instagram Web','не текущий','00:03','00:04','Мария','@test','<svg','@<img','<img src=x onerror',
    'Бот вернул','после обновления','Уже непрочитано','Не подтверждено','Не удалось','Пропущено','Нет данных']) assert.ok(text.includes(part),part);
  const both=await panel.locator('.aid-reply').first().innerText();
  assert.match(both,/Бот вернул.*00:04.*Последнее входящее после ответа: метка не видна.*00:05/s);
  for(const [i,label] of ['метка видна','метка не видна','проверить не удалось'].entries()) {
   const row=await panel.locator('.aid-reply').nth(6+i).innerText();
   assert.ok(row.includes('Последнее входящее после ответа: '+label),row);
   assert.match(row,/Проверка: .*00:05/);
   assert.doesNotMatch(row,/менеджер|бот вернул|прочитал|00:04/i);
  }
  assert.equal(await panel.locator('img,svg,a').count(),0);
  assert.match(text,/Уникальных получателей\s+3/);
  assert.match(text,/Сообщений\s+51/);
  assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1 && el.getBoundingClientRect().right<=innerWidth+1),`Ширина ${width}`);
  const download=page.waitForEvent('download');
  await button('Скачать CSV').tap();
  const csv=await readFile(await (await download).path(),'utf8');
  assert.match(csv,/Дата ответа .*Instagram Web.*метка видна;.*метка не видна;.*проверить не удалось/);
  assert.match(csv,/2026-01-01;2;45;1;2;3/);
  assert.match(csv,/Итого[^;]*;3;51;2;2;4\s*$/);
  assert.ok(!csv.includes('Мария'));
  await button('Далее').tap();
  await panel.getByText('Последняя страница').waitFor();
  assert.equal(requests.at(-1),'?from=2025-12-27&to=2026-01-02&page=2');
  const from=panel.getByLabel('С даты'), to=panel.getByLabel('По дату');
  const apply=button('Показать');
  const count=requests.length;
  await from.fill('2026-01-03');
  await apply.tap();
  await panel.getByRole('alert').waitFor();
  assert.equal(await button('Скачать CSV').count(),0);
  await from.fill('2024-01-01');
  await to.fill('2025-01-01');
  await apply.tap();
  await panel.getByText(/не более 366/i).waitFor();
  assert.equal(requests.length,count);
  await to.fill('2024-12-31');
  failure=500;
  await apply.tap();
  await button('Повторить').waitFor();
  assert.equal(requests.at(-1),'?from=2024-01-01&to=2024-12-31&page=1');
  failure=200;
  await button('Повторить').tap();
  await button('Повторить').waitFor();
  assert.equal(await panel.locator('img').count(),0);
  failure=0;
  await button('Повторить').tap();
  await panel.getByText('Ответ 1').waitFor();
  let release;
  hold=new Promise(resolve=>release=resolve);
  const slow=page.waitForRequest(/dialogs.*2026-01-01/);
  await button('Вчера').tap();
  const req=await slow;
  assert.equal(requests.at(-1),'?from=2026-01-01&to=2026-01-01&page=1');
  hold=null;
  await button('7 дней').tap();
  await panel.getByText('Ответ 1').waitFor();
  release();
  await (await req.response()).finished();
  await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r()))));
  assert.equal(await panel.getByText('Ответ 1').isVisible(),true);
  await button('Сегодня').tap();
  await panel.getByText(/Нет ответов/).waitFor();
  await page.locator('[data-ai-tab=templates]').tap();
  assert.equal(await panel.isVisible(),false);
  if(width===393 || width===1280){
   await tab.tap();
   await panel.getByText(/Нет ответов/).waitFor();
   const delayed=width===1280;
   if(delayed) hold=new Promise(resolve=>release=resolve);
   const pending=page.waitForRequest(/dialogs.*2025-12-27/);
   await button('7 дней').tap();
   const report=await pending;
   if(!delayed) await panel.getByText('Ответ 1').waitFor();
   await page.locator('#sidebarLogoutBtn').dispatchEvent('click');
   await page.locator('#loginId').fill('second@example.test');
   const children=()=>panel.evaluate(el=>el.childNodes.length);
   const guest=await children();
   await page.locator('#loginPwd').fill('test-only');
   await page.locator('#loginForm button').tap();
   await page.waitForFunction(()=>JSON.parse(localStorage.getItem('user'))?.id==='u2');
   if(delayed){
    release();
    await (await report.response()).finished();
    await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r()))));
   }
   logoutChecks.push({delayed,guest,second:await children(),leak:(await panel.textContent()).includes('Ответ 1')});
  }
  assert.deepEqual(errors,[]);
  assert.deepEqual(unexpected,[]);
  console.log(width,'OK');
  await page.close();
 }
 assert.deepEqual(logoutChecks,[false,true].map(delayed=>({delayed,guest:0,second:0,leak:false})));
} finally {await browser.close();}
