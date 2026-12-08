// Собранный UI и stateful API fixtures: ни одного запроса к production.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const {chromium}=await import(process.env.SAMAYA_PLAYWRIGHT_PATH||'playwright');
const browser=await chromium.launch({channel:'chrome',headless:true});
const dist=new URL('../dist/',import.meta.url).pathname;
async function fixture(width,config={}){
 const page=await browser.newPage({viewport:{width,height:852}}),writes=[],reads=[],errors=[];
 const template={id:'t1',title:'Приветствие',topic:'greeting',body:'Здравствуйте!\nЧем можем помочь?',matcher:'Клиент здоровается',enabled:true,autosend:true,...config.parent};
 const candidate={city:'common',matcher:template.matcher,enabled:template.enabled,autosend:template.autosend,test_exempt:false,steps:[{type:'text',text:template.body,after:'stop'}]};
 let releaseImport;const importPause=new Promise(resolve=>{releaseImport=resolve;});
 let snapshot={template_id:'t1',version:3,variants:config.variants||[]},imported=false;
 const preview={template_id:'t1',expected_version:3,eligible:true,reason_code:null,message:'Текущий ответ можно перенести.',source_revision:'opaque-source-revision',candidate,warnings:[],...config.preview};
 page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>{errors.push('native '+d.type());d.dismiss();});
 await page.route('**/*',async route=>{
  const req=route.request(),u=new URL(req.url());if(u.hostname!=='samaya.test')return route.abort();
  if(u.pathname.startsWith('/api/')){
   if(['POST','PUT','PATCH','DELETE'].includes(req.method()))writes.push({method:req.method(),path:u.pathname,body:req.postDataJSON()});else if(req.method()==='GET')reads.push(u.pathname);
   let data={items:[]};
   if(u.pathname==='/api/salons/ai/channel')data=config.channel||{test_mode:true,test_users:['tester']};
   if(u.pathname==='/api/salons/ai/templates/t1'&&req.method()==='PUT'){Object.assign(template,req.postDataJSON());data=template;}
   if(u.pathname==='/api/salons/ai/templates')data={items:[config.textReadbackConflict&&writes.length?{...template,body:'Другая редакция'}:template]};
   if(u.pathname.endsWith('/legacy-import')){
    if(req.method()==='GET'){
     if(config.previewError)return route.fulfill({status:503,json:{message:'Проверка текущего ответа недоступна'}});
     data=preview;
    }else{
     assert.equal(req.method(),'POST');assert.deepEqual(req.postDataJSON(),{expected_version:3,source_revision:'opaque-source-revision'});
     if(config.holdImport)await importPause;
     if(config.conflict)return route.fulfill({status:409,json:{message:'Текущий ответ изменён'}});
     if(config.postError)return route.fulfill({status:503,json:{message:'Ответ записи недоступен'}});
     if(config.postAbort)return route.abort();
     snapshot={template_id:'t1',version:4,variants:[structuredClone(candidate)]};imported=true;
     data=config.post?config.post(structuredClone(snapshot)):snapshot;
    }
   }
   if(u.pathname.endsWith('/scenario')){
    if(req.method()==='PUT'){const body=req.postDataJSON();assert.equal(body.expected_version,snapshot.version);snapshot={...snapshot,version:snapshot.version+1,variants:structuredClone(body.variants)};}
    data=imported&&config.get?config.get(structuredClone(snapshot)):snapshot;
   }
   return route.fulfill({json:data});
  }
  const file=u.pathname==='/'?'index.html':u.pathname.slice(1);
  try{await route.fulfill({body:await readFile(dist+file),contentType:file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':'text/html'});}catch{await route.fulfill({status:404,body:''});}
 });
 await page.addInitScript(role=>{
  const claims={role:role==='owner'?'owner':'admin',permissions:{'ai.view':true,'ai.manage':role!=='view'},exp:4102444800};
  localStorage.setItem('access_token','e30.'+btoa(JSON.stringify(claims))+'.test');localStorage.setItem('user',JSON.stringify({id:'u1',...claims}));
 },config.role||'owner');
 await page.goto('http://samaya.test/#aiassistant');await page.locator('.ai-tpl-edit').click();
 const modal=page.locator('[data-scenario-modal]');await modal.locator('.scenario-audience').waitFor();
 return {page,modal,writes,reads,errors,template,candidate,releaseImport,snapshot:()=>snapshot};
}
async function checkLayout(modal,width){
 const rect=await modal.boundingBox();assert.ok(rect.x>=0&&rect.x+rect.width<=width+1);
 assert.equal(await modal.locator('[data-content]').evaluate(e=>e.scrollWidth<=e.clientWidth+1),true,'Нет горизонтального overflow');
}
async function confirmImport(modal){await modal.locator('[data-import]').click();await modal.locator('[data-yes]').click();}
try {
 for(const width of [320,393,768,1280]){
  const {page,modal,writes}=await fixture(width,{parent:{autosend:false}});
  const audience=modal.getByRole('group',{name:'Кому отвечать',exact:true});
  await audience.waitFor({timeout:2000});
  assert.equal(await audience.getByRole('radio',{name:'Только тестовым аккаунтам',exact:true}).isVisible(),true);
  assert.equal(await audience.getByRole('radio',{name:'Всем',exact:true}).isVisible(),true);
  await audience.getByRole('radio',{name:'Только тестовым аккаунтам',exact:true}).check();
  assert.deepEqual(writes,[],'Тестовая аудитория без сценария не создаёт запись');
  await checkLayout(modal,width);
  if(process.env.SAMAYA_UI_ARTIFACT_DIR)await page.screenshot({path:process.env.SAMAYA_UI_ARTIFACT_DIR+`/audience-before-${width}.png`});
  await modal.getByRole('button',{name:'Изменить текст',exact:true}).scrollIntoViewIfNeeded();
  if(process.env.SAMAYA_UI_ARTIFACT_DIR)await page.screenshot({path:process.env.SAMAYA_UI_ARTIFACT_DIR+`/legacy-text-action-${width}.png`});
  await modal.getByRole('button',{name:'Изменить текст',exact:true}).click({timeout:2000});
  const editor=page.locator('[data-template-modal]'),body=editor.locator('[name="body"]');
  const submitRect=await editor.locator('[data-submit]').boundingBox(),editorRect=await editor.boundingBox();
  assert.ok(submitRect.x+submitRect.width<=editorRect.x+editorRect.width,'Кнопка сохранения текста не обрезается');
  assert.equal(await editor.locator('main').evaluate(e=>e.scrollWidth<=e.clientWidth+1),true,'Редактор текста без overflow');
  assert.equal(await body.evaluate(e=>document.activeElement===e),true,'Фокус сразу в тексте');
  await body.fill('Отмена правки');await page.keyboard.press('Escape');await editor.getByRole('button',{name:'Отбросить изменения'}).click();
  assert.deepEqual(writes,[],'Отмена редактора не пишет');
  await page.locator('.ai-tpl-edit').click();await modal.getByRole('button',{name:'Изменить текст',exact:true}).click();
  await body.fill('Новые часы 09:00–21:00');
  if(process.env.SAMAYA_UI_ARTIFACT_DIR)await page.screenshot({path:process.env.SAMAYA_UI_ARTIFACT_DIR+`/text-editor-${width}.png`});
  await editor.locator('[data-submit]').click();await editor.waitFor({state:'detached'});
  assert.equal(writes.length,1);assert.equal(writes[0].method,'PUT');assert.equal(writes[0].path,'/api/salons/ai/templates/t1');
  assert.equal(writes[0].body.body,'Новые часы 09:00–21:00');assert.equal(Object.hasOwn(writes[0].body,'enabled'),false);assert.equal(Object.hasOwn(writes[0].body,'autosend'),false);
  await page.locator('.ai-tpl-edit').click();await modal.getByText('Новые часы 09:00–21:00',{exact:true}).waitFor();
  await page.close();console.log('PASS visible audience and direct edit '+width);
 }
 for(const width of [320,393,768,1280]){
  const f=await fixture(width,{parent:{autosend:false},channel:{test_mode:false}}),{page,modal,writes,reads}=f;
  const all=()=>modal.getByRole('radio',{name:'Всем',exact:true});
  await modal.getByText(/Общая обкатка выключена/).waitFor({timeout:2000});
  await all().click();assert.equal(writes.length,0);await modal.locator('[data-yes]').click();
  await modal.locator('[data-field="matcher"]').waitFor();
  assert.equal(writes.length,1);assert.equal(f.snapshot().variants[0].test_exempt,false);
  assert.equal(await all().isChecked(),false,'Импорт не является одобрением');
  await all().click();await modal.locator('[data-no]').click();assert.equal(writes.length,1);
  await all().click();await modal.locator('[data-yes]').click();await modal.locator('[data-save]').click();
  await modal.getByText('Сохранено',{exact:true}).waitFor();
  assert.deepEqual(writes[1].body,{expected_version:4,variants:[{...f.candidate,test_exempt:true}]});
  assert.equal(f.template.autosend,false);assert.equal(f.snapshot().variants[0].autosend,false);
  await modal.getByRole('radio',{name:'Только тестовым аккаунтам',exact:true}).check();
  await modal.locator('[data-save]').click();await modal.getByText('Сохранено',{exact:true}).waitFor();
  assert.equal(f.snapshot().variants[0].autosend,false);assert.equal(f.snapshot().variants[0].test_exempt,false);
  assert.equal(reads.filter(p=>p.endsWith('/channel')).length,1,'Нет N+1 чтений режима');
  await checkLayout(modal,width);await page.close();console.log('PASS audience separate approval/global off '+width);
 }
 for(const width of [320,393,768,1280]){
  for(const [name,config] of Object.entries({unknown:{channel:{}},dynamic:{preview:{eligible:false,candidate:null,message:'Динамический ответ нельзя переносить автоматически.'}},manage:{role:'manage'},view:{role:'view'}})){
   const {page,modal,writes}=await fixture(width,config);
   if(name==='unknown')await modal.getByText(/Общий режим обкатки неизвестен/).waitFor();
   if(name==='dynamic'){
    assert.equal(await modal.getByRole('radio',{name:'Всем',exact:true}).isDisabled(),true);
    await modal.locator('summary').click();assert.equal(await modal.locator('[data-create]').isEnabled(),true);
    await modal.locator('[data-city="moscow"]').click();assert.match(await modal.locator('.scenario-audience').innerText(),/вариант этого города ещё не создан/);
   }
   if(['manage','view'].includes(name)){
    const all=modal.getByRole('radio',{name:'Всем',exact:true});assert.equal(await all.isDisabled(),true);
    await all.evaluate(e=>{e.disabled=false;e.checked=true;e.dispatchEvent(new Event('change'));});
    assert.equal(await modal.locator('[data-confirm]').isVisible(),false);
   }
   assert.deepEqual(writes,[]);await checkLayout(modal,width);await page.close();console.log(`PASS audience ${name} ${width}`);
  }
  for(const config of [{conflict:true},{get:s=>({...s,version:3})}]){
   const {page,modal,writes}=await fixture(width,config);await modal.getByRole('radio',{name:'Всем',exact:true}).click();await modal.locator('[data-yes]').click();
   await modal.locator('[data-message]').filter({hasText:/Конфликт:|Неопределённый результат/}).waitFor();
   await modal.locator('[data-save]').evaluate(e=>{e.disabled=false;e.click();});await page.keyboard.press('Enter');
   assert.equal(writes.length,1);assert.equal(await modal.locator('[data-content]').evaluate(e=>e.inert),true);await page.close();console.log('PASS audience conflict fence '+width);
  }
  const variant={city:'common',matcher:'Часы работы',enabled:false,autosend:false,test_exempt:false,steps:[{type:'text',text:'С 10 до 20',after:'stop'}]};
  const f=await fixture(width,{variants:[variant]}),{page,modal,writes}=f;
  await modal.locator('[data-step-field="text"]').fill('Новая редакция');await modal.getByRole('radio',{name:'Всем',exact:true}).click();
  assert.equal(await modal.locator('[data-confirm]').isVisible(),false);assert.match(await modal.locator('[data-message]').innerText(),/Сначала сохраните/);assert.deepEqual(writes,[]);
  await modal.locator('[data-save]').click();await modal.getByText('Сохранено',{exact:true}).waitFor();
  await modal.getByRole('radio',{name:'Всем',exact:true}).click();await modal.locator('[data-yes]').click();
  await modal.locator('[data-step-field="text"]').fill('Правка после одобрения');
  assert.equal(await modal.getByRole('radio',{name:'Всем',exact:true}).isChecked(),false,'Правка сразу снимает видимое одобрение');
  await modal.locator('[data-save]').click();await modal.getByText('Сохранено',{exact:true}).waitFor();
  assert.equal(writes.at(-1).body.variants[0].test_exempt,false);assert.equal(writes.at(-1).body.variants[0].autosend,false);
  await checkLayout(modal,width);await page.close();console.log('PASS audience dirty and demote '+width);
 }
 for(const width of [320,393,768,1280]){
  const f=await fixture(width,{holdImport:true}),{page,modal,writes}=f;
  await modal.getByRole('radio',{name:'Всем',exact:true}).click();
  const posted=page.waitForRequest(r=>r.method()==='POST'&&r.url().endsWith('/legacy-import'));
  await modal.locator('[data-yes]').click();await posted;
  assert.equal(await modal.locator('[data-content]').evaluate(e=>e.inert),true);
  await modal.getByRole('radio',{name:'Всем',exact:true}).evaluate(e=>e.dispatchEvent(new Event('change')));
  assert.equal(await modal.locator('[data-confirm]').isVisible(),false);assert.equal(writes.length,1);
  f.releaseImport();await modal.locator('[data-field="matcher"]').waitFor();
  assert.equal(f.snapshot().variants[0].test_exempt,false);await page.close();console.log('PASS audience busy guard '+width);
  const t=await fixture(width,{textReadbackConflict:true});
  await t.modal.getByRole('button',{name:'Изменить текст',exact:true}).click();const editor=t.page.locator('[data-template-modal]');
  await editor.locator('[name="body"]').fill('Сохранённая новая редакция');await editor.locator('[data-submit]').click();
  await editor.locator('[data-message]').filter({hasText:/повторное чтение не подтвердилось/}).waitFor();
  assert.equal(await editor.locator('[data-submit]').isDisabled(),true);
  await editor.locator('[data-submit]').evaluate(e=>{e.disabled=false;e.click();});await t.page.keyboard.press('Enter');
  assert.equal(t.writes.length,1);await t.page.close();console.log('PASS text readback fence '+width);
 }
}finally{await browser.close();}
