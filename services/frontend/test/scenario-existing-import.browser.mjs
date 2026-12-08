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
 let snapshot={template_id:'t1',version:3,variants:[]},imported=false;
 const preview={template_id:'t1',expected_version:3,eligible:true,reason_code:null,message:'Текущий ответ можно перенести.',source_revision:'opaque-source-revision',candidate,warnings:[],...config.preview};
 page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>{errors.push('native '+d.type());d.dismiss();});
 await page.route('**/*',async route=>{
  const req=route.request(),u=new URL(req.url());if(u.hostname!=='samaya.test')return route.abort();
  if(u.pathname.startsWith('/api/')){
   if(['POST','PUT','PATCH','DELETE'].includes(req.method()))writes.push({method:req.method(),path:u.pathname,body:req.postDataJSON()});else if(req.method()==='GET')reads.push(u.pathname);
   let data={items:[]};
   if(u.pathname==='/api/salons/ai/channel')data={test_mode:true,test_users:['tester']};
   if(u.pathname==='/api/salons/ai/templates')data={items:[template]};
   if(u.pathname.endsWith('/legacy-import')){
    if(req.method()==='GET'){
     if(config.previewError)return route.fulfill({status:503,json:{message:'Проверка текущего ответа недоступна'}});
     data=preview;
    }else{
     assert.equal(req.method(),'POST');assert.deepEqual(req.postDataJSON(),{expected_version:3,source_revision:'opaque-source-revision'});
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
 const modal=page.locator('[data-scenario-modal]');await modal.locator('.scenario-empty').waitFor();
 return {page,modal,writes,reads,errors,template,candidate,snapshot:()=>snapshot};
}
async function checkLayout(modal,width){
 const rect=await modal.boundingBox();assert.ok(rect.x>=0&&rect.x+rect.width<=width+1);
 assert.equal(await modal.locator('[data-content]').evaluate(e=>e.scrollWidth<=e.clientWidth+1),true,'Нет горизонтального overflow');
}
async function confirmImport(modal){await modal.locator('[data-import]').click();await modal.locator('[data-yes]').click();}
const filter=process.argv[2]||'all';
assert.ok(['all','happy','gates','safety','explanation'].includes(filter),'Неизвестный набор тестов');
try{
 for(const width of [320,393,768,1280]){
  if(filter==='all'||filter==='explanation'){
   const {page,modal,writes,errors}=await fixture(width,{preview:{eligible:false,candidate:null,message:'Фото нужно загрузить заново в сценарном редакторе.',warnings:['Текущий ответ останется без изменений.']}});
   assert.match(await modal.locator('.scenario-empty').innerText(),/Текущий ответ останется без изменений/,'Показываем предупреждения сервера');
   assert.doesNotMatch(await modal.locator('.scenario-empty').innerText(),/текст и условия перенесутся автоматически/,'Не обещаем импорт unsupported');
   await modal.locator('summary').click();assert.match(await modal.locator('.scenario-empty').innerText(),/заменит текущую обработку/);
   assert.equal(await modal.locator('[data-create]').isVisible(),true);assert.deepEqual(writes,[]);assert.deepEqual(errors,[]);
   await checkLayout(modal,width);await page.close();console.log(`PASS existing import explanation ${width}`);
  }
  if(filter==='all'||filter==='gates'){
   for(const parent of [{enabled:false,autosend:true},{enabled:true,autosend:false},{enabled:false,autosend:false}]){
    const f=await fixture(width,{parent}),{page,modal,writes,errors,candidate}=f;
    assert.equal(await modal.locator('[data-import]').innerText(),'Использовать текущий ответ');
    assert.match(await modal.locator('.scenario-empty').innerText(),/Автоматические ответы запрещены/);
    await confirmImport(modal);await modal.locator('[data-field="matcher"]').waitFor();
    assert.deepEqual(f.snapshot().variants,[candidate],'Наследуются все parent flags');
    await modal.locator('[data-mode="test"]').click();
    assert.match(await modal.locator('[data-preview]').innerText(),/Автоматические ответы запрещены общими ограничениями/,'Не обещаем автоответ при parent false');
    assert.equal(writes.length,1);assert.deepEqual(errors,[]);await checkLayout(modal,width);await page.close();
    console.log(`PASS existing import parent ${parent.enabled}/${parent.autosend} ${width}`);
   }
   for(const role of ['manage','view']){
    const {page,modal,writes,errors}=await fixture(width,{role});
    assert.equal(await modal.locator('[data-import]').isEnabled(),role==='manage');
    if(role==='manage'){
     await confirmImport(modal);await modal.locator('[data-field="matcher"]').waitFor();
     assert.equal(await modal.locator('[data-mode="all"]').isDisabled(),true);
     await modal.locator('[data-mode="all"]').evaluate(e=>{e.disabled=false;e.click();});
     assert.equal(await modal.locator('[data-confirm]').isVisible(),false);assert.equal(writes.length,1);
    }else{await modal.locator('[data-import]').evaluate(e=>{e.disabled=false;e.click();});assert.equal(await modal.locator('[data-confirm]').isVisible(),false);assert.deepEqual(writes,[]);}
    assert.deepEqual(errors,[]);await page.close();console.log(`PASS existing import RBAC ${role} ${width}`);
   }
   for(const [name,config] of Object.entries({
    dynamic:{preview:{eligible:false,candidate:null,message:'Динамический ответ нельзя переносить автоматически.'}},
    unknown:{preview:{eligible:null,message:'Неизвестная тема'}},
    unavailable:{previewError:true},
    unbound:{preview:{template_id:'t2'}},
    stale:{preview:{expected_version:2}},
    noSource:{preview:{source_revision:''}}
   })){
    const {page,modal,writes,errors}=await fixture(width,config);
    assert.equal(await modal.locator('[data-import]').count(),0,'Fail closed '+name);
    if(name==='dynamic')assert.match(await modal.innerText(),/Динамический ответ нельзя переносить автоматически/);
    else assert.match(await modal.innerText(),/Проверка переноса текущего ответа недоступна/);
    assert.equal(await modal.locator('[data-save]').isDisabled(),true);assert.deepEqual(writes,[]);
    for(const city of ['moscow','kaspiysk','unknown']){
     await modal.locator(`[data-city="${city}"]`).click();
     const text=await modal.locator('.scenario-empty').innerText();
     if(city==='moscow')assert.match(text,/Для Москвы/);else assert.doesNotMatch(text,/Москв/);
     assert.equal(await modal.locator('[data-create]').isEnabled(),true);
    }
    assert.deepEqual(errors,[]);await checkLayout(modal,width);await page.close();console.log(`PASS existing import unsupported ${name} ${width}`);
   }
  }
  if(filter==='all'||filter==='safety')for(const [name,config] of Object.entries({
   conflict:{conflict:true},
   serverError:{postError:true},
   networkAbort:{postAbort:true},
   emptyPost:{post:s=>({...s,variants:[]})},
   approvedPost:{post:s=>({...s,variants:[{...s.variants[0],test_exempt:true}]}),get:s=>({...s,variants:[{...s.variants[0],test_exempt:true}]})},
   staleGet:{get:s=>({...s,version:3,variants:[]})},
   foreignGet:{get:s=>({...s,template_id:'t2'})},
   differentGet:{get:s=>({...s,variants:[{...s.variants[0],matcher:'Чужие условия'}]})},
   stalePost:{post:s=>({...s,version:3})},
   foreignPost:{post:s=>({...s,template_id:'t2'})},
   invalidPost:{post:s=>({...s,variants:null})},
   futurePost:{post:s=>({...s,version:5})}
  })){
   const {page,modal,writes,errors,candidate}=await fixture(width,config);
   // Сохраняем обработчик, чтобы доказать guard, а не только CSS/inert.
   await modal.locator('[data-import]').evaluate(e=>{window.importButton=e;});
   await confirmImport(modal);
   await modal.locator('[data-message]').filter({hasText:/Конфликт:|Неопределённый результат/}).waitFor();
   assert.equal(await modal.locator('[data-content]').evaluate(e=>e.inert),true,'Повторные writes заблокированы '+name);
   assert.equal(await modal.locator('[data-save]').isDisabled(),true);
   if(name!=='conflict')assert.equal(await modal.locator('[data-step-field="text"]').inputValue(),candidate.steps[0].text,'Черновик сохранён');
   await page.evaluate(()=>window.importButton.click());
   await modal.locator('[data-save]').evaluate(e=>{e.disabled=false;e.click();});
   await modal.locator('[data-gate]').first().evaluate(e=>e.click());
   await page.keyboard.press('Enter');
   // Подтверждение также не должно обходить блокировку.
   if(await modal.locator('[data-confirm]').isVisible())await modal.locator('[data-yes]').click();
   assert.equal(writes.length,1,'Нет повторной записи после '+name);assert.deepEqual(errors,[]);
   await checkLayout(modal,width);await page.keyboard.press('Escape');assert.equal(await modal.count(),0);
   await page.close();console.log(`PASS existing import ${name} ${width}`);
  }
  if(filter==='all'||filter==='happy'){
   const f=await fixture(width),{page,modal,writes,reads,errors,candidate}=f;
   assert.equal(await modal.locator('[data-import]').count(),1,'Есть автоматическое сохранение текущего ответа, а не только пустой черновик');
   assert.equal(await modal.locator('[data-import]').innerText(),'Сохранить текущий ответ в обкатке');
   assert.match(await modal.innerText(),/Один общий ответ, без разделения по городам/);
   assert.doesNotMatch(await modal.locator('.scenario-empty').innerText(),/Москв|legacy/i);
   assert.equal(await modal.locator('[data-field="matcher"]').count(),0,'Preview не создаёт dirty editor');
   assert.equal(await modal.locator('[data-save]').isDisabled(),true);assert.deepEqual(writes,[]);
   assert.ok(reads.some(p=>p.endsWith('/legacy-import')));await checkLayout(modal,width);
   if(process.env.SAMAYA_UI_ARTIFACT_DIR)await page.screenshot({path:process.env.SAMAYA_UI_ARTIFACT_DIR+`/existing-before-${width}.png`});
   await modal.locator('[data-import]').click();
   if(process.env.SAMAYA_UI_ARTIFACT_DIR)await page.screenshot({path:process.env.SAMAYA_UI_ARTIFACT_DIR+`/existing-confirm-${width}.png`});
   await modal.locator('[data-no]').click();assert.deepEqual(writes,[]);
   await page.keyboard.press('Escape');assert.equal(await modal.count(),0,'Cancel без dirty/подтверждения');assert.deepEqual(writes,[]);
   await page.locator('.ai-tpl-edit').click();await modal.locator('[data-import]').waitFor();
   await confirmImport(modal);await modal.getByText('Текущий ответ сохранён. Одобрение «Всем» — отдельный шаг.',{exact:true}).waitFor();
   assert.equal(writes.length,1);assert.equal(writes[0].method,'POST');assert.deepEqual(f.snapshot().variants,[candidate]);
   assert.equal(await modal.locator('[data-create]').count(),0,'Нет дополнительной пустой копии');
   assert.match(await modal.innerText(),/Один общий ответ, без разделения по городам/,'После переноса назначение common по-прежнему понятно');
   assert.equal(await modal.locator('[data-field="matcher"]').inputValue(),candidate.matcher);
   assert.equal(await modal.locator('[data-step-field="text"]').inputValue(),candidate.steps[0].text);
   assert.match(await modal.locator('[data-mode-display]').innerText(),/обкатка/);await checkLayout(modal,width);
   await modal.locator('[data-mode="all"]').click();await modal.locator('[data-no]').click();assert.equal(writes.length,1);
   await modal.locator('[data-mode="all"]').click();await modal.locator('[data-yes]').click();assert.equal(writes.length,1,'Approval сначала локальный');
   await modal.locator('[data-save]').click();await modal.getByText('Сохранено',{exact:true}).waitFor();
   assert.equal(writes.length,2);assert.equal(writes[1].method,'PUT');
   assert.deepEqual(writes[1].body,{expected_version:4,variants:[{...candidate,test_exempt:true}]});
   assert.equal(f.template.body,candidate.steps[0].text);assert.equal(f.template.matcher,candidate.matcher);
   assert.deepEqual([f.template.enabled,f.template.autosend],[true,true]);assert.deepEqual(errors,[]);
   const previews=reads.filter(p=>p.endsWith('/legacy-import')).length;
   await page.keyboard.press('Escape');await page.locator('.ai-tpl-edit').click();await modal.locator('[data-field="matcher"]').waitFor();
   assert.equal(reads.filter(p=>p.endsWith('/legacy-import')).length,previews,'Непустой сценарий не запрашивает preview');
   assert.equal(writes.length,2,'Повторное открытие ничего не пишет');
   if(process.env.SAMAYA_UI_ARTIFACT_DIR)await page.screenshot({path:process.env.SAMAYA_UI_ARTIFACT_DIR+`/existing-import-${width}.png`});
   await page.close();console.log('PASS existing import happy '+width);
  }
 }
}finally{await browser.close();}
