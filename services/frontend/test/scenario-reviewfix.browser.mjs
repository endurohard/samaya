// Регрессии независимого review на собранном UI, без боевых запросов.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const {chromium}=await import(process.env.SAMAYA_PLAYWRIGHT_PATH||'playwright');
const browser=await chromium.launch({channel:'chrome',headless:true});
const dist=new URL('../dist/',import.meta.url).pathname;
const variant=(city='moscow')=>({city,matcher:'Исходные условия',enabled:true,autosend:true,test_exempt:false,steps:[{type:'text',text:'Исходный текст',after:'stop'}]});
async function fixture(width,transform={}){
 const page=await browser.newPage({viewport:{width,height:852}}),writes=[],errors=[];
 let snapshot={template_id:'t1',version:3,variants:[variant(),{...variant('kaspiysk'),test_exempt:true}]},putDone=false;
 page.on('pageerror',e=>errors.push(e.message));
 page.on('dialog',d=>{errors.push('native '+d.type());d.dismiss();});
 await page.route('**/*',async route=>{
  const req=route.request(),u=new URL(req.url());if(u.hostname!=='samaya.test')return route.abort();
  if(u.pathname.startsWith('/api/')){
   let data={items:[]};
   if(u.pathname==='/api/salons/ai/templates')data={items:[{id:'t1',title:'Review',body:'Legacy',enabled:true,autosend:true}]};
   if(u.pathname.endsWith('/scenario')){
    if(req.method()==='PUT'){
     const body=req.postDataJSON();writes.push(body);assert.equal(body.expected_version,snapshot.version);
     snapshot={...snapshot,version:body.expected_version+1,variants:structuredClone(body.variants)};putDone=true;
     data=transform.put?transform.put(structuredClone(snapshot)):snapshot;
    }else data=putDone&&transform.get?transform.get(structuredClone(snapshot)):snapshot;
   }
   return route.fulfill({json:data});
  }
  const file=u.pathname==='/'?'index.html':u.pathname.slice(1);
  try{await route.fulfill({body:await readFile(dist+file),contentType:file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':'text/html'});}catch{await route.fulfill({status:404,body:''});}
 });
 await page.addInitScript(()=>{localStorage.setItem('access_token','e30.'+btoa(JSON.stringify({role:'owner',exp:4102444800}))+'.test');localStorage.setItem('user',JSON.stringify({id:'u1',role:'owner'}));});
 await page.goto('http://samaya.test/#aiassistant');await page.locator('.ai-tpl-edit').click();
 const modal=page.locator('[data-scenario-modal]');await modal.locator('[data-field="matcher"]').waitFor();
 return {page,modal,writes,errors};
}
const filter=process.argv[2];
try{
 for(const width of [320,393,768,1280]){
  if(!filter||filter==='approval')for(const field of ['text','matcher']){
   const {page,modal,writes,errors}=await fixture(width);
   await modal.locator('[data-mode="all"]').click();await modal.locator('[data-yes]').click();
   await modal.locator(field==='text'?'[data-step-field="text"]':'[data-field="matcher"]').fill('Изменено после одобрения');
   assert.match(await modal.locator('[data-mode-display]').innerText(),/черновик/,'Локальное одобрение аннулируется правкой '+field);
   await modal.locator('[data-save]').click();await modal.getByText('Сохранено',{exact:true}).waitFor();
   assert.deepEqual([writes[0].variants[0].enabled,writes[0].variants[0].autosend,writes[0].variants[0].test_exempt],[false,false,false]);
   assert.deepEqual(writes[0].variants[1],{...variant('kaspiysk'),test_exempt:true},'Каспийск не меняется');
   assert.deepEqual(errors,[]);await page.close();console.log(`PASS approval ${field} ${width}`);
  }
  if(!filter||filter==='readback')for(const [name,transform] of Object.entries({
   stale:{get:s=>({...s,version:s.version-1,variants:[variant(),{...variant('kaspiysk'),test_exempt:true}]})},
   different:{get:s=>({...s,variants:[{...s.variants[0],matcher:'Чужая редакция'},s.variants[1]]})},
   foreignGet:{get:s=>({...s,template_id:'t2'})},
   futureGet:{get:s=>({...s,version:s.version+1})},
   stalePut:{put:s=>({...s,version:s.version-1})},
   foreignPut:{put:s=>({...s,template_id:'t2'})},
   invalidPut:{put:s=>({...s,variants:null})},
   unboundPut:{put:({template_id,...s})=>s},
   fractionalPut:{put:s=>({...s,version:4.5})}
  })){
   const {page,modal,writes,errors}=await fixture(width,transform);
   await modal.locator('[data-step-field="text"]').fill('Новый локальный черновик');
   await modal.locator('[data-save]').click();
   await modal.locator('[data-message]').filter({hasText:/Сохранено|Неопределённый результат|Запись принята/}).waitFor();
   assert.notEqual(await modal.locator('[data-message]').innerText(),'Сохранено',name+' не доказывает сохранение');
   assert.match(await modal.locator('[data-message]').innerText(),/Неопределённый результат/);
   assert.equal(await modal.locator('[data-step-field="text"]').inputValue(),'Новый локальный черновик',name+' сохраняет draft');
   assert.equal(await modal.locator('[data-save]').isDisabled(),true);
   assert.equal(await modal.locator('[data-content]').evaluate(e=>e.inert),true);
   // Даже повторный программный click/Enter не должны запускать второй PUT.
   await modal.locator('[data-save]').evaluate(e=>{e.disabled=false;e.click();});
   await page.keyboard.press('Enter');
   assert.equal(writes.length,1);assert.deepEqual(errors,[]);
   await page.close();console.log(`PASS readback ${name} ${width}`);
  }
  if(!filter||filter==='normalization')for(const approval of [true,false]){
   const normalize=s=>({...s,variants:s.variants.map(v=>({...v,test_exempt:false,matcher:v.matcher.trim(),steps:v.steps.map(step=>({...step,text:step.text?.trim()}))}))});
   const {page,modal,writes,errors}=await fixture(width,{put:normalize,get:s=>{
    const n=normalize(s);return {variants:n.variants.map(v=>Object.fromEntries(Object.entries(v).reverse())).reverse(),version:n.version,template_id:n.template_id};
   }});
   if(approval){await modal.locator('[data-mode="all"]').click();await modal.locator('[data-yes]').click();}
   else{
    await modal.locator('[data-field="matcher"]').fill('  Нормализованные условия  ');
    await modal.locator('[data-step-field="text"]').fill('  Нормализованный текст  ');
   }
   await modal.locator('[data-save]').click();await modal.getByText('Сохранено',{exact:true}).waitFor();
   assert.equal(writes[0].variants[0].test_exempt,approval);
   if(!approval){
    assert.equal(await modal.locator('[data-field="matcher"]').inputValue(),'Нормализованные условия');
    assert.equal(await modal.locator('[data-step-field="text"]').inputValue(),'Нормализованный текст');
   }
   assert.match(await modal.locator('[data-mode-display]').innerText(),/обкатка/,'Сброс одобрения сервером авторитетен');
   assert.equal(await modal.locator('[data-save]').isDisabled(),true);
   assert.deepEqual(errors,[]);await page.close();console.log(`PASS normalization ${approval?'approval':'content'} ${width}`);
  }
 }
}finally{await browser.close();}
