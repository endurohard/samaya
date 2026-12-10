// Собранный UI: stateful жизнь сессии, неверные proof и фактически отправленные payload/key.
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
const {chromium}=await import(process.env.SAMAYA_PLAYWRIGHT_PATH||'/Users/bagamedovyusup/work/samaya/tests/node_modules/playwright/index.mjs');
const company='11111111-1111-4111-8111-111111111111',sub='22222222-2222-4222-8222-222222222222',product='33333333-3333-4333-8333-333333333333';
const otherCompany='55555555-5555-4555-8555-555555555555',otherUser='66666666-6666-4666-8666-666666666666';
const makeToken=(company_id,sub)=>'e30.'+Buffer.from(JSON.stringify({company_id,sub,role:'owner'})).toString('base64url')+'.test';
const token=makeToken(company,sub),user={id:sub,role:'owner',full_name:'Recovery test'};
const sessions={original:{access_token:token,user},coworker:{access_token:makeToken(company,otherUser),user:{...user,id:otherUser}},tenant:{access_token:makeToken(otherCompany,sub),user}};
const browser=await chromium.launch({channel:'chrome',headless:true});
function validResult(body){
 // Независимая ожидаемая нормализация API, не импортируем проверяющий модуль UI.
 const input={request_key:body.request_key};
 for(const key of ['supplier_id','warehouse_id','invoice_number'])if(body[key]!==undefined)input[key]=body[key];
 input.invoice_number_kind=body.invoice_number_kind??'manual';
 for(const key of ['invoice_date','notes'])if(body[key]!==undefined)input[key]=body[key];
 input.items=body.items.map(it=>({...it,unit_cost:it.unit_cost??0}));
 const invoice={id:'44444444-4444-4444-8444-444444444444',company_id:company,created_by:sub,warehouse_id:'77777777-7777-4777-8777-777777777777',supplier_id:body.supplier_id??null,notes:body.notes??null,invoice_number:body.invoice_number_kind==='internal'?'ВН-'+body.invoice_date.replaceAll('-','')+'-000001':body.invoice_number??null,invoice_number_kind:body.invoice_number_kind,invoice_date:body.invoice_date,total_amount:Math.round(body.items.reduce((s,it)=>s+it.qty*it.unit_cost,0)*100)/100};
 return {request:{key:body.request_key,fingerprint:createHash('sha256').update(JSON.stringify(input)).digest('hex')},invoice,lots:body.items.map((it,i)=>({id:`88888888-8888-4888-8888-${String(i).padStart(12,'0')}`,company_id:company,warehouse_id:invoice.warehouse_id,supplier_id:invoice.supplier_id,source_invoice_id:invoice.id,product_id:it.product_id,qty_received:it.qty,unit_cost:it.unit_cost,expires_at:null}))};
}
async function login(page,account='original'){
 await page.evaluate(account=>{const f=document.querySelector('#loginForm');f.querySelector('[name=identifier]').value=account+'@test.local';f.querySelector('[name=password]').value='test-only';f.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));},account);
 await page.waitForFunction(()=>!document.body.classList.contains('guest'));
 await page.evaluate(()=>document.querySelector('a.nav-item[data-view=inventory]').click());
}
async function logout(page){await page.evaluate(()=>document.querySelector('#logoutBtn').click());await page.waitForFunction(()=>document.body.classList.contains('guest'));}
async function setup(width,{guest=false,partial=false,retryForbidden=false}={}){
 const page=await browser.newPage({viewport:{width,height:1000}}),posts=[],authorizations=[];
 const control={valid:false,read404:false,mutate:null,delayPost:false,delayRead:false,delayedStatus:201,release:null,refresh:false,postStatus:null};let saved;
 await page.route('**/*',async route=>{
  const req=route.request(),u=new URL(req.url());if(u.hostname!=='localhost')return route.abort();
  if(u.pathname.startsWith('/api/')){
   if(u.pathname==='/api/auth/login'&&req.method()==='POST'){const name=JSON.parse(req.postData()).email.split('@')[0];return route.fulfill({json:{...(sessions[name]||sessions.original),refresh_token:'test-refresh'}});}
   if(u.pathname==='/api/auth/refresh')return route.fulfill({json:{access_token:token,refresh_token:'test-refresh-rotated'}});
   if(u.pathname==='/api/inventory/products')return route.fulfill({json:{items:[{id:product,name:'Recovery',unit:'шт',is_active:true,stock_qty:0}]}});
   if(u.pathname==='/api/inventory/receipts'&&req.method()==='POST'){
    posts.push(JSON.parse(req.postData()));authorizations.push(req.headers().authorization);saved=validResult(posts.at(-1));
    if(control.delayPost){await new Promise(resolve=>{control.release=resolve;});return route.fulfill({status:control.delayedStatus,json:control.delayedStatus===201?saved:{error:'expired'}});}
    if(control.refresh&&posts.length===1)return route.fulfill({status:401,json:{error:'expired'}});
    if(control.postStatus)return route.fulfill({status:control.postStatus,json:{error:'validation'}});
    if(retryForbidden&&posts.length===2)return route.fulfill({status:403,json:{error:'forbidden'}});
    if(control.valid)return route.fulfill({json:saved});
    if(!partial)return route.abort('failed');
    return route.fulfill({json:{invoice:{id:'44444444-4444-4444-8444-444444444444',invoice_number:'UNRELATED',invoice_number_kind:'manual'},lots:[]}});
   }
   if(u.pathname.startsWith('/api/inventory/receipts/')){
    if(control.delayRead&&!u.pathname.includes('by-request'))await new Promise(resolve=>{control.release=resolve;});
    if(control.read404)return route.fulfill({status:404,json:{error:'not found'}});
    if(control.valid){const result=structuredClone(saved);if(control.mutate)control.mutate(result,u.pathname);return route.fulfill({json:result});}
    return route.fulfill({json:{invoice:{id:'44444444-4444-4444-8444-444444444444',invoice_number:'UNRELATED',invoice_number_kind:'manual'},lots:[]}});
   }
   return route.fulfill({json:{items:[]}});
  }
  try {const f=u.pathname==='/'?'index.html':u.pathname.slice(1);return route.fulfill({body:await readFile(new URL('../dist/'+f,import.meta.url)),contentType:f.endsWith('.js')?'text/javascript':f.endsWith('.css')?'text/css':'text/html'});}catch{return route.fulfill({status:404,body:''});}
 });
 if(!guest) await page.addInitScript(({token,user})=>{if(!localStorage.getItem('access_token')){localStorage.setItem('access_token',token);localStorage.setItem('user',JSON.stringify(user));}},{token,user});
 await page.goto('http://localhost/#inventory');if(guest)await login(page);
 await page.locator('#productsList .row-item').first().waitFor();return {page,posts,control,authorizations};
}
let internalMode=false;
async function fill(page){await page.locator('#addReceiptToggle').click();if(internalMode)await page.locator('#rGenerateInternal').click();else await page.locator('#rInvoice').fill('SUPPLIER-RECOVERY');await page.locator('.r-product').selectOption(product);await page.locator('.r-qty').fill('3');await page.getByRole('button',{name:'Принять поступление',exact:true}).click();}
async function assertFenced(page,posts,count){
 assert.equal(await page.locator('#addReceiptToggle').isDisabled(),true,'Нельзя новый ключ без подтверждения');
 await page.locator('#addReceiptForm').evaluate(f=>f.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true})));
 assert.equal(posts.length,count,'Нет скрытого нового POST');
 const stored=await page.evaluate(()=>Object.keys(sessionStorage).filter(k=>k.startsWith('inventory-receipt:')));
 assert.deepEqual(stored,[`inventory-receipt:${company}:${sub}`]);
 assert.ok(!(await page.locator('#receiptStatus').innerText()).includes('Подтверждено'));
}
const enabled=s=>!process.argv[2]||process.argv[2]===s;
try {for(const width of [320,393,768,1280]){for(const internal of [false,true]){internalMode=internal;
 if(enabled('identity')){
  const {page,posts}=await setup(width,{guest:true});await fill(page);await page.locator('#rRetryReceipt').waitFor();
  await page.reload();await page.locator('#productsList .row-item').first().waitFor();
  await assertFenced(page,posts,1);await page.locator('#rRetryReceipt').click();await page.locator('#rRetryReceipt').waitFor();
  assert.deepEqual(posts[1],posts[0]);
  // Чужой пользователь той же компании, затем тот же пользователь другой компании не видят draft/pending.
  for(const account of ['coworker','tenant']){
   await logout(page);await login(page,account);
   assert.equal(await page.locator('#addReceiptToggle').isDisabled(),false);
   assert.equal(await page.locator('#receiptRecovery').isHidden(),true);
   assert.equal(await page.locator('#rInvoice').inputValue(),'');assert.equal(await page.locator('.r-qty').count(),0);
   assert.equal(posts.length,2);
   await logout(page);await login(page);await assertFenced(page,posts,2);
  }
  await page.close();console.log('PASS identity login/reload/logout/user/tenant '+width+' '+internal);
 }
 if(enabled('proof')){
  const {page,posts}=await setup(width,{partial:true});await fill(page);
  await page.waitForFunction(()=>!document.querySelector('#receiptRecovery').hidden||document.querySelector('#receiptStatus').textContent.includes('Подтверждено'));
  await assertFenced(page,posts,1);assert.equal(await page.locator('.r-qty').inputValue(),'3');
  await page.reload();await page.locator('#rCheckReceipt').waitFor();await page.locator('#rCheckReceipt').click();await page.locator('#rCheckReceipt').waitFor();
  await assertFenced(page,posts,1);await page.locator('#rRetryReceipt').click();await page.locator('#rRetryReceipt').waitFor();
  assert.deepEqual(posts[1],posts[0]);await assertFenced(page,posts,2);
  await page.close();console.log('PASS partial proof/reload/next action '+width+' '+internal);
 }
 if(enabled('uncertain')){
  const {page,posts,control}=await setup(width,{retryForbidden:true});await fill(page);await page.locator('#rRetryReceipt').waitFor();
  await page.locator('#rRetryReceipt').click();
  await page.waitForFunction(()=>!document.querySelector('#receiptRecovery').hidden||document.querySelector('#receiptStatus').textContent.includes('Не принято'));
  await assertFenced(page,posts,2);assert.deepEqual(posts[1],posts[0]);
  await page.reload();await page.locator('#rRetryReceipt').waitFor();await assertFenced(page,posts,2);
  control.read404=true;await page.locator('#rCheckReceipt').click();await page.locator('#rCheckReceipt').waitFor();await assertFenced(page,posts,2);
  await page.locator('#rRetryReceipt').click();await page.locator('#rRetryReceipt').waitFor();assert.deepEqual(posts[2],posts[0]);
  for(const status of [400,500]){
   control.postStatus=status;const count=posts.length;await page.locator('#rRetryReceipt').click();await page.locator('#rRetryReceipt').waitFor();await assertFenced(page,posts,count+1);assert.deepEqual(posts.at(-1),posts[0]);
  }
  control.postStatus=null;const beforeRecovery=posts.length;
  // Только положительное bound committed proof снимает блокировку, без ещё одного POST.
  control.read404=false;control.valid=true;await page.locator('#rCheckReceipt').click();
  await page.waitForFunction(()=>document.querySelector('#receiptStatus').textContent.includes('Подтверждено'));
  assert.equal(posts.length,beforeRecovery);await fill(page);await page.waitForFunction(()=>document.querySelector('#receiptStatus').textContent.includes('Подтверждено'));
  assert.notEqual(posts.at(-1).request_key,posts[0].request_key);
  await page.close();console.log('PASS unknown/retry403/404/reload/bound recovery/new receipt '+width+' '+internal);
 }
 if(enabled('binding')){
  const mutations={key:r=>r.request.key=otherUser,hash:r=>r.request.fingerprint='0'.repeat(64),foreign:r=>r.invoice.company_id=otherCompany,id:r=>r.invoice.id=otherUser,number:r=>r.invoice.invoice_number='WRONG',kind:r=>r.invoice.invoice_number_kind=internal?'manual':'internal',date:r=>r.invoice.invoice_date='2020-01-01',partial:r=>r.lots=[],qty:r=>r.lots[0].qty_received=4,cost:r=>r.lots[0].unit_cost=1,product:r=>r.lots[0].product_id=otherUser};
  const {page,posts,control}=await setup(width);control.valid=true;
  // POST корректен; GET журнала/фактической накладной не может подменить исходную редакцию.
  control.mutate=mutations.key;await fill(page);await page.locator('#rCheckReceipt').waitFor();await assertFenced(page,posts,1);
  for(const [name,mutate] of Object.entries(mutations)){
   control.mutate=(r,path)=>{if(path.includes('by-request')&&['key','hash'].includes(name)||!path.includes('by-request')&&!['key','hash'].includes(name))mutate(r);};
   await page.locator('#rRetryReceipt').click();await page.locator('#rCheckReceipt').waitFor();await assertFenced(page,posts,posts.length);
   assert.deepEqual(posts.at(-1),posts[0],name+' сохраняет ключ/редакцию');
  }
  control.mutate=null;await page.locator('#rCheckReceipt').click();await page.waitForFunction(()=>document.querySelector('#receiptStatus').textContent.includes('Подтверждено'));
  await page.close();console.log('PASS binding key/hash/foreign/id/number/kind/date/partial/qty/cost/product '+width+' '+internal);
 }
 if(enabled('late')){
  for(const [phase,status] of [['post',201],['post',401],['read',200]]){
   const {page,posts,control,authorizations}=await setup(width,{guest:true});control.delayPost=phase==='post';control.delayRead=phase==='read';control.valid=phase==='read';control.delayedStatus=status;
   await fill(page);while(!control.release)await new Promise(r=>setTimeout(r,10));
   await logout(page);await login(page,'coworker');control.release();
   // Дожидаемся обработки позднего POST, а не только прихода сетевого ответа.
   await page.waitForFunction(({phase,status})=>document.querySelector('#apiLog').textContent.includes(phase==='post'?'/api/inventory/receipts → '+status:'/api/inventory/receipts/44444444-4444-4444-8444-444444444444 → 200'),{phase,status});
   assert.equal(posts.length,1);assert.deepEqual(authorizations,['Bearer '+token]);
   assert.equal(await page.locator('#receiptStatus').innerText(),'');assert.equal(await page.locator('#addReceiptToggle').isDisabled(),false);
   await logout(page);await login(page);await assertFenced(page,posts,1);
   await page.close();
  }
  const {page,posts,control}=await setup(width,{guest:true});control.valid=true;control.refresh=true;await fill(page);
  await page.waitForFunction(()=>document.querySelector('#receiptStatus').textContent.includes('Подтверждено'));
  assert.equal(posts.length,2);assert.deepEqual(posts[1],posts[0]);await page.close();
  console.log('PASS late POST success/401/readback isolation and same-identity refresh '+width+' '+internal);
 }
 if(enabled('precision')){
  const {page,posts,control}=await setup(width);await page.locator('#addReceiptToggle').click();
  assert.equal(await page.locator('.r-qty').getAttribute('step'),'0.001');assert.equal(await page.locator('.r-cost').getAttribute('step'),'0.01');
  for(const [qty,cost] of [['100','0.014'],['1.0004','100']]){
   await page.locator('.r-qty').fill(qty);await page.locator('.r-cost').fill(cost);
   await page.locator('#addReceiptForm').evaluate(f=>f.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true})));
   assert.equal(posts.length,0);assert.match(await page.locator('#receiptStatus').innerText(),/не более 3.*не более 2/);
  }
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  // Первый окончательный 400 остаётся редактируемым: неизвестного предыдущего POST ещё не было.
  control.postStatus=400;await page.locator('.r-qty').fill('1');await page.locator('.r-cost').fill('1');await page.getByRole('button',{name:'Принять поступление',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('#receiptStatus').textContent.includes('Не принято'));
  assert.equal(await page.locator('#addReceiptToggle').isDisabled(),false);assert.equal(posts.length,1);
  assert.deepEqual(await page.evaluate(()=>Object.keys(sessionStorage).filter(k=>k.startsWith('inventory-receipt:'))),[]);
  await page.close();console.log('PASS precision UI and initial definitive 400 '+width+' '+internal);
 }
}}}finally{await browser.close();}
