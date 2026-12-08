// Проверяем именно собранный CRM: каскад общих кнопок здесь важнее изолированного CSS.
import assert from 'node:assert/strict';
import {readFile, mkdir, writeFile} from 'node:fs/promises';
const {chromium}=await import(process.env.SAMAYA_PLAYWRIGHT_PATH||'playwright');
const browser=await chromium.launch({channel:'chrome',headless:true});
const dist=new URL('../dist/',import.meta.url).pathname;
const artifactDir=process.env.SAMAYA_UI_ARTIFACT_DIR;
if(artifactDir)await mkdir(artifactDir,{recursive:true});
const titles=['Приветствие','Режим работы','Цена: второй подбородок','Адрес и как добраться','Благодарность','Как проходит лазерная липосакция','Стоимость услуг','Запись на приём'];
const templates=Array.from({length:28},(_,i)=>({id:'t'+i,title:i===27?'ОченьДлинноеНазваниеБезПробелов'.repeat(8):titles[i%titles.length],body:'Сохранённый общий ответ',matcher:'Условие',enabled:i%3!==2,autosend:i%4===0,shortcut:i%3===2?String(i):null}));
const initialUsers=['it.izberbash','madina.dii__','diora_n_'];
const unsafe='<img src=x onerror=alert(1)>';
const reports=[];
function contrast({color,background}) {
 const luminance=c=>{const rgb=c.match(/[\d.]+/g).slice(0,3).map(Number).map(n=>n/255).map(n=>n<=.04045?n/12.92:((n+.055)/1.055)**2.4);return rgb[0]*.2126+rgb[1]*.7152+rgb[2]*.0722;};
 const a=luminance(color),b=luminance(background);return (Math.max(a,b)+.05)/(Math.min(a,b)+.05);
}
const mutations=requests=>requests.filter(r=>!['GET','HEAD','OPTIONS'].includes(r.method));
try {
 for(const width of [1280,1920,768,393,320]){
  const page=await browser.newPage({viewport:{width,height:1000}}),requests=[],errors=[];
  let users=[...initialUsers],unsafeFixture=false;
  page.on('pageerror',e=>errors.push(e.message));
  page.on('dialog',d=>{errors.push('native '+d.type());void d.dismiss();});
  await page.route('**/*',async route=>{
   const req=route.request(),u=new URL(req.url());
   if(u.hostname!=='samaya.test')return route.abort();
   if(u.pathname.startsWith('/api/')){
    requests.push({path:u.pathname,method:req.method(),body:req.postData()});
    let data={items:[]};
    if(u.pathname==='/api/salons/ai/templates')data={items:templates.map((t,i)=>unsafeFixture&&i===26?{...t,title:unsafe,shortcut:unsafe}:t)};
    if(u.pathname==='/api/salons/ai/channel'){
     if(req.method()==='PUT')users=req.postDataJSON().test_users;
     data={test_mode:true,test_users:users};
    }
    if(u.pathname==='/api/salons/ai/channel/reset')data={found:true,cleared:{price:1,intro:1}};
    if(u.pathname.endsWith('/scenario'))data={template_id:u.pathname.split('/').at(-2),version:0,variants:[]};
    return route.fulfill({json:data});
   }
   const file=u.pathname==='/'?'index.html':u.pathname.slice(1);
   try{await route.fulfill({body:await readFile(dist+file),contentType:file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':'text/html'});}catch{await route.fulfill({status:404,body:''});}
  });
  await page.addInitScript(()=>{
   localStorage.setItem('access_token','e30.'+btoa(JSON.stringify({role:'owner',exp:4102444800}))+'.test');
   localStorage.setItem('user',JSON.stringify({id:'u1',role:'owner'}));
  });
  await page.goto('http://samaya.test/#aiassistant');
  await page.locator('.scenario-list-row').last().waitFor();
  await page.locator('#aiTestList .row-item').last().waitFor();
  await page.evaluate(()=>document.fonts.ready);
  const rows=page.locator('#aiTplList > .scenario-list-row');
  assert.equal(await rows.count(),28);
  const metrics=await rows.evaluateAll(es=>es.map(e=>{
   const title=e.querySelector('.ai-tpl-card-title'),status=e.querySelector('.hint'),action=e.querySelector('.ai-tpl-edit'),s=getComputedStyle(title),r=e.getBoundingClientRect(),t=title.getBoundingClientRect(),b=status.getBoundingClientRect(),a=action.getBoundingClientRect();
   return {height:r.height,y:r.y,x:r.x,right:r.right,title:{x:t.x,right:t.right,width:t.width,border:s.borderTopWidth,align:s.textAlign,padding:s.padding,display:s.display},status:{x:b.x,right:b.right},action:{x:a.x,right:a.right,width:a.width,height:a.height}};
  }));
  if(width>=768){
   for(const r of metrics.slice(0,-1))assert.ok(r.height>=52&&r.height<=64,`Обычная строка ${r.height}px, нужна плотность 52–64px`);
   assert.ok(metrics[1].y-metrics[0].y<=64,'Плотность списка с межстрочным зазором ≤64px');
   assert.ok(metrics.every(r=>Math.abs(r.action.x-metrics[0].action.x)<1),'Единая правая колонка действий');
   assert.ok(metrics.every(r=>r.title.right<=r.status.x),'Длинное название не выталкивает статусы');
  }
  for(const r of metrics){
   assert.equal(r.title.align,'left','Название слева');assert.equal(r.title.border,'0px','Название — текстовая кнопка без рамки');
   assert.ok(r.status.right<=r.action.x,'Статусы не перекрывают действие');assert.ok(r.action.right<=width,'Действие внутри экрана');
   if(width<=700)assert.ok(r.action.height>=44,'Мобильное действие имеет достаточную область нажатия');
  }
  const whitelist=page.locator('#aiTestList > .row-item');
  const accounts=await whitelist.evaluateAll(es=>es.map(e=>{const r=e.getBoundingClientRect();return {x:r.x,y:r.y,right:r.right,height:r.height};}));
  if(width>=1280)assert.ok(accounts.every(r=>Math.abs(r.y-accounts[0].y)<1),'Три тестовых аккаунта в компактной сетке, не три полные строки');
  for(const control of await whitelist.locator('button').all()){
   const r=await control.boundingBox();assert.ok(r.x>=0&&r.x+r.width<=width,'Whitelist controls внутри экрана');
   if(width<=700)assert.ok(r.height>=44,'Кнопки аккаунтов доступны на mobile');
  }
  const statuses=rows.locator('.scenario-list-status');
  assert.equal(await statuses.count(),28,'Каждая строка имеет компактную группу badges');
  for(let i=0;i<templates.length;i++){
   assert.deepEqual(await statuses.nth(i).locator('.scenario-list-badge').allTextContents(),[...(templates[i].shortcut?['Код '+templates[i].shortcut]:[]),templates[i].enabled?'Включён':'Выключен',templates[i].autosend?'Авто':'Без авто']);
   assert.equal(await statuses.nth(i).evaluate(e=>getComputedStyle(e).fontStyle),'normal','Статусы без курсива');
  }
  const readability=await rows.locator('.scenario-list-badge').evaluateAll(es=>es.map(e=>{const s=getComputedStyle(e);return {fontSize:parseFloat(s.fontSize),color:s.color,background:s.backgroundColor};}));
  assert.ok(readability.every(s=>s.fontSize>=12),'Badges читаемы: не меньше 12px');
  const badgeContrasts=readability.map(contrast);
  assert.ok(badgeContrasts.every(c=>c>=4.5),'Контраст всех badges ≥4.5; минимум '+Math.min(...badgeContrasts));
  const titleButton=rows.first().locator('.ai-tpl-card-title');
  await titleButton.evaluate(e=>e.disabled=true);
  await page.waitForTimeout(200); // Иначе замеряется промежуточный цвет transition, а не disabled.
  const disabledStyle=await titleButton.evaluate(e=>{const s=getComputedStyle(e);return {color:s.color,background:s.backgroundColor,cursor:s.cursor};});
  assert.ok(contrast(disabledStyle)>=4.5,'Даже недоступная кнопка читаема: контраст '+contrast(disabledStyle));
  assert.equal(disabledStyle.cursor,'not-allowed');
  await titleButton.evaluate(e=>e.disabled=false);
  await page.waitForTimeout(200);
  assert.doesNotMatch(await page.locator('#aiTplList').innerText(),/Всем|Опубликован/,'Legacy flags не обещают публикацию');
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Нет горизонтального overflow');
  assert.equal(requests.filter(r=>r.path.endsWith('/scenario')).length,0,'Нет N+1 запросов сценариев для списка');
  assert.equal(requests.filter(r=>r.path==='/api/salons/ai/templates'&&r.method==='GET').length,1,'Список получает только один GET');
  assert.deepEqual(mutations(requests),[],'Нет записей при загрузке');
  await rows.last().locator('.ai-tpl-edit').click({trial:true});
  if(artifactDir){
   await page.evaluate(()=>scrollTo(0,0));await page.screenshot({path:artifactDir+'/overview-'+width+'.png'});
   await rows.first().evaluate(e=>e.scrollIntoView({block:'start'}));await page.screenshot({path:artifactDir+'/list-'+width+'.png'});
   await rows.last().locator('.ai-tpl-edit').click({trial:true});await page.screenshot({path:artifactDir+'/long-'+width+'.png'});
  }
  // Те же две точки входа, что у владельца: никакой записи при просмотре и возврат фокуса.
  for(const opener of [titleButton,rows.nth(2).locator('.ai-tpl-edit')]){
   await opener.click();
   const modal=page.locator('[data-scenario-modal]');
   await modal.getByText('Сохранённый общий ответ',{exact:false}).waitFor();
   if(artifactDir)await page.screenshot({path:artifactDir+'/modal-'+width+'.png'});
   await modal.locator('footer [data-close]').click();
   assert.equal(await modal.count(),0);
   assert.equal(await opener.evaluate(e=>e===document.activeElement),true,'Назад возвращает фокус в список');
  }
  assert.equal(requests.filter(r=>r.path.endsWith('/scenario')).length,2,'Чтение сценария только по открытию');
  assert.deepEqual(mutations(requests),[],'Просмотр обоих окон не пишет данные');
  await titleButton.focus();await page.keyboard.press('Tab');
  const action=rows.first().locator('.ai-tpl-edit');
  assert.equal(await action.evaluate(e=>e===document.activeElement),true);
  assert.equal(await action.evaluate(e=>getComputedStyle(e).outlineStyle),'solid','Клавиатурный фокус виден');
  await titleButton.hover();await page.waitForTimeout(200);
  assert.equal(await titleButton.evaluate(e=>getComputedStyle(e).textDecorationLine),'underline','Hover обозначает текстовую кнопку');
  // Сброс по-прежнему требует второго клика; add/delete используют прежние payload.
  const reset=whitelist.first().locator('.ai-test-reset');
  await reset.click();assert.equal(await reset.innerText(),'Точно?');assert.deepEqual(mutations(requests),[]);
  await reset.click();await page.locator('#aiTestMsg').getByText(/сброшено/).waitFor();
  assert.deepEqual(JSON.parse(mutations(requests).at(-1).body),{username:initialUsers[0]});
  assert.equal(mutations(requests).at(-1).path,'/api/salons/ai/channel/reset');
  await whitelist.last().locator('.ai-test-del').click();
  await page.waitForFunction(()=>document.querySelectorAll('#aiTestList > .row-item').length===2);
  assert.deepEqual(JSON.parse(mutations(requests).at(-1).body),{test_mode:true,test_users:initialUsers.slice(0,2)});
  await page.locator('#aiTestUser').fill('@New.Account');await page.locator('#aiTestUser').press('Enter');
  await page.waitForFunction(()=>document.querySelectorAll('#aiTestList > .row-item').length===3);
  assert.deepEqual(JSON.parse(mutations(requests).at(-1).body),{test_mode:true,test_users:[...initialUsers.slice(0,2),'new.account']});
  // Статический legacy-текст остаётся текстом, в том числе в новом badge с кодом.
  unsafeFixture=true;await page.reload();await rows.nth(26).getByRole('button',{name:unsafe,exact:true}).waitFor();
  assert.equal(await rows.locator('img,script').count(),0,'Нет XSS через title/shortcut');
  assert.equal(await rows.nth(26).locator('.scenario-list-badge').first().textContent(),'Код '+unsafe);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Длинный код также не создаёт overflow');
  assert.equal(mutations(requests).length,3,'Только явные reset/delete/add');
  assert.deepEqual(errors,[]);
  reports.push({width,rows:metrics,accounts,badgeMinContrast:Math.min(...badgeContrasts),disabledContrast:contrast(disabledStyle),disabledStyle});
  if(artifactDir)await writeFile(artifactDir+'/metrics.json',JSON.stringify(reports,null,2));
  console.log('PASS assistant list '+JSON.stringify({width,ordinaryHeight:metrics[0].height,longHeight:metrics.at(-1).height,actionX:metrics[0].action.x,badgeMinContrast:Math.min(...badgeContrasts),disabledContrast:contrast(disabledStyle)}));
  await page.close();
 }
}finally{await browser.close();}
