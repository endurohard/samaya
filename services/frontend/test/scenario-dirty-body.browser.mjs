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
// Потеря локального сценария при переходе из legacy-preview в редактор текста.
try {
 for(const width of [320,393,768,1280]){
  const variant={city:'common',matcher:'Часы работы',enabled:false,autosend:false,test_exempt:false,steps:[{type:'text',text:'С 10 до 20',after:'stop'}]};
  const f=await fixture(width,{variants:[variant]}),{page,modal,writes}=f;
  await modal.locator('[data-field="matcher"]').fill('Несохранённые условия');
  await modal.locator('[data-delete-variant]').click();
  await modal.locator('[data-yes]').click();
  assert.equal(await modal.locator('[data-save]').isEnabled(),true);
  assert.equal(await modal.locator('[data-confirm]').isVisible(),false);
  await modal.locator('[data-edit-body]').click();
  const editor=page.locator('[data-template-modal]');
  assert.equal(await modal.locator('[data-confirm]').isVisible(),true,'Dirty legacy body action requires inline discard confirmation');
  assert.equal(await editor.count(),0,'Редактор не открывается до подтверждения');
  assert.equal(await modal.locator('[data-content]').evaluate(e=>e.inert),true);
  assert.equal(await modal.locator('[data-save]').isDisabled(),true);
  assert.deepEqual(writes,[]);
  await modal.locator('[data-no]').click();
  assert.equal(await modal.isVisible(),true);
  assert.equal(await editor.count(),0);
  assert.equal(await modal.locator('[data-confirm]').isVisible(),false);
  assert.equal(await modal.locator('[data-content]').evaluate(e=>e.inert),false);
  assert.equal(await modal.locator('[data-save]').isEnabled(),true,'Локальное удаление остаётся несохранённым после отмены');
  assert.equal(await modal.locator('[data-field="matcher"]').count(),0,'Отмена не восстанавливает удалённый локально вариант');
  assert.equal(await modal.locator('[data-edit-body]').isVisible(),true);
  assert.deepEqual(f.snapshot().variants,[variant],'Серверный сценарий не меняется');
  assert.deepEqual(writes,[]);
  await modal.locator('[data-edit-body]').click();
  assert.equal(await modal.locator('[data-confirm]').isVisible(),true);
  await modal.locator('[data-yes]').click();
  await editor.waitFor();
  assert.equal(await page.locator('[data-scenario-modal]:not([data-template-modal])').count(),0);
  assert.equal(await editor.locator('[name="body"]').evaluate(e=>document.activeElement===e),true,'После подтверждения фокус в тексте');
  assert.equal(await editor.locator('[name="body"]').inputValue(),f.template.body);
  assert.deepEqual(f.snapshot().variants,[variant]);assert.deepEqual(writes,[]);assert.deepEqual(f.errors,[]);
  await page.close();console.log('PASS dirty legacy body cancel/confirm '+width);
  const clean=await fixture(width);
  await clean.modal.locator('[data-edit-body]').click();
  const cleanEditor=clean.page.locator('[data-template-modal]');await cleanEditor.waitFor();
  assert.equal(await clean.page.locator('[data-scenario-modal]:not([data-template-modal])').count(),0);
  assert.equal(await cleanEditor.locator('[data-confirm]').isVisible(),false);
  assert.equal(await cleanEditor.locator('[name="body"]').evaluate(e=>document.activeElement===e),true);
  assert.deepEqual(clean.writes,[]);assert.deepEqual(clean.errors,[]);
  await clean.page.close();console.log('PASS clean legacy body direct '+width);
 }
} finally {await browser.close();}
