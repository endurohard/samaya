// Собранный UI обращается к настоящему локальному inventory-service и PostgreSQL.
import assert from 'node:assert/strict';
import {readFile,mkdir} from 'node:fs/promises';
export async function runReceiptBrowser({db,token,base,product}) {
 const {chromium}=await import(process.env.SAMAYA_PLAYWRIGHT_PATH||'playwright');
 const browser=await chromium.launch({channel:'chrome',headless:true});
 const dist=new URL('../dist/',import.meta.url).pathname;
 const snapshot=async()=> (await db.query(`SELECT (SELECT count(*)::int FROM inventory.supplier_invoices) invoices,(SELECT count(*)::int FROM inventory.stock_lots) lots,(SELECT count(*)::int FROM inventory.stock_movements) movements,(SELECT COALESCE(sum(last_number),0)::int FROM inventory.receipt_number_counters) counter`)).rows[0];
 try { for(const width of [320,393,768,1280]) {
  const page=await browser.newPage({viewport:{width,height:1000}}), requests=[],errors=[];
  let dropPost=false, dropReadback=false;
  page.on('pageerror',e=>errors.push(e.message)); page.on('dialog',d=>{errors.push('native dialog');void d.dismiss();});
  await page.route('**/*',async route=>{
   const req=route.request(),u=new URL(req.url());
   if(u.hostname!=='localhost')return route.abort();
   if(u.pathname.startsWith('/api/')) {
    requests.push({method:req.method(),path:u.pathname,body:req.postData()});
    // Реальные маршруты накладных и списания; личный кабинет проверяется отдельным набором с миграцией 098.
    if(u.pathname.startsWith('/api/inventory/')&&!u.pathname.endsWith('/tech-cards')&&!u.pathname.startsWith('/api/inventory/low-stock/')) {
     const response=await fetch(base+u.pathname+u.search,{method:req.method(),headers:{authorization:'Bearer '+token,'content-type':'application/json'},...(req.postData()?{body:req.postData()}: {})});
     const responseBody=await response.text();
     if(dropPost&&req.method()==='POST'&&u.pathname==='/api/inventory/receipts'){dropPost=false;return route.abort('failed');}
     if(dropReadback&&req.method()==='GET'&&/^\/api\/inventory\/receipts\/[a-f0-9-]{36}$/.test(u.pathname)){dropReadback=false;return route.abort('failed');}
     return route.fulfill({status:response.status,body:responseBody,contentType:'application/json'});
    }
    return route.fulfill({json:{items:[]}});
   }
   const file=u.pathname==='/'?'index.html':u.pathname.slice(1);
   try {return route.fulfill({body:await readFile(dist+file),contentType:file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':'text/html'});}catch{return route.fulfill({status:404,body:''});}
  });
  await page.addInitScript(({token})=>{localStorage.setItem('access_token',token);localStorage.setItem('user',JSON.stringify({id:'test',role:'owner'}));},{token});
  const before=await snapshot();
  await page.goto('http://localhost/#inventory');
  await page.locator('#productsList .row-item').first().waitFor();
  await page.locator('#addReceiptToggle').click();
  const generate=page.getByRole('button',{name:'Сгенерировать внутренний',exact:true});
  await generate.waitFor({timeout:3000});
  await page.locator('#rInvoice').fill('REAL-123');assert.equal(await generate.isDisabled(),true);
  await page.locator('#addReceiptToggle').click();await page.locator('#addReceiptToggle').click();
  assert.equal(await page.locator('#rInvoice').inputValue(),'REAL-123');
  await page.locator('#rInvoice').fill(''); await generate.click();
  assert.notEqual(await page.locator('#rInvoice').getAttribute('placeholder'),'AB-001','Внутренний режим не показывает образец номера поставщика');
  assert.match(await page.locator('#rNumberHint').innerText(),/Внутренний номер будет присвоен при приёмке/);
  assert.match(await page.locator('#rNumberHint').innerText(),/не номер поставщика/i);
  await page.getByRole('button',{name:'Ввести номер поставщика',exact:true}).click();
  assert.equal(await page.locator('#rInvoice').isDisabled(),false);
  await generate.click();await page.locator('#addReceiptCancel').click();
  assert.deepEqual(await snapshot(),before,'open/generate/cancel не пишут даже счётчик');
  assert.deepEqual(requests.filter(r=>r.method!=='GET'&&r.path.startsWith('/api/inventory/')),[]);
  await page.locator('#addReceiptToggle').click();await generate.click();
  await page.locator('.r-product').selectOption(product);await page.locator('.r-qty').fill('3');await page.locator('.r-cost').fill('2');
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Нет overflow '+width);
  if(process.env.SAMAYA_UI_ARTIFACT_DIR){await mkdir(process.env.SAMAYA_UI_ARTIFACT_DIR,{recursive:true});await page.screenshot({path:process.env.SAMAYA_UI_ARTIFACT_DIR+'/receipt-'+width+'.png',fullPage:true});}
  await page.getByRole('button',{name:'Принять поступление',exact:true}).dblclick();
  await page.waitForFunction(()=>document.querySelector('#receiptStatus')?.textContent.includes('Подтверждено'));
  const post=requests.filter(r=>r.method==='POST'&&r.path==='/api/inventory/receipts');assert.equal(post.length,1);
  const body=JSON.parse(post[0].body);assert.match(body.request_key,/^[a-f0-9-]{36}$/);assert.equal(body.invoice_number_kind,'internal');assert.equal(body.supplier_id,undefined);
  const saved=(await db.query('SELECT response FROM inventory.receipt_requests WHERE request_key=$1',[body.request_key])).rows[0].response;
  assert.ok(requests.some(r=>r.path==='/api/inventory/receipts/'+saved.invoice.id&&r.method==='GET'),'Точное чтение id');
  assert.match(await page.locator('#receiptStatus').innerText(),new RegExp(saved.invoice.invoice_number));
  await page.locator('#receiptsList').getByText(saved.invoice.invoice_number,{exact:false}).first().waitFor();
  assert.deepEqual(await snapshot(),{invoices:before.invoices+1,lots:before.lots+1,movements:before.movements+1,counter:before.counter+1});
  // Таймаут после COMMIT: reload сохраняет fence; только явный retry тем же payload/key.
  const acceptedCount=await snapshot();
  await page.locator('#addReceiptToggle').click();
  await page.locator('#rInvoice').fill('SUPPLIER-'+width);
  await page.locator('.r-product').selectOption(product);await page.locator('.r-qty').fill('1.001');await page.locator('.r-cost').fill('2.01');
  dropPost=true;
  await page.getByRole('button',{name:'Принять поступление',exact:true}).click();
  await page.locator('#rCheckReceipt').waitFor();
  assert.equal(await page.locator('#addReceiptCancel').isDisabled(),true);
  const uncertainPost=requests.filter(r=>r.method==='POST'&&r.path==='/api/inventory/receipts').at(-1);
  const uncertainBody=JSON.parse(uncertainPost.body);assert.notEqual(uncertainBody.request_key,body.request_key);
  await page.reload();await page.locator('#rRetryReceipt').waitFor();
  assert.equal(await page.locator('#addReceiptToggle').isDisabled(),true);
  assert.equal(requests.filter(r=>r.method==='POST'&&r.path==='/api/inventory/receipts').length,2,'Нет автоматического повтора после reload');
  await page.locator('#rRetryReceipt').click();
  await page.waitForFunction(()=>document.querySelector('#receiptStatus')?.textContent.includes('Подтверждено'));
  const retried=requests.filter(r=>r.method==='POST'&&r.path==='/api/inventory/receipts').at(-1);
  assert.deepEqual(JSON.parse(retried.body),uncertainBody);
  assert.equal(uncertainBody.items[0].qty,1.001);assert.equal(uncertainBody.items[0].unit_cost,2.01);
  assert.match(await page.locator('#receiptStatus').innerText(),new RegExp('SUPPLIER-'+width));
  assert.deepEqual(await snapshot(),{invoices:acceptedCount.invoices+1,lots:acceptedCount.lots+1,movements:acceptedCount.movements+1,counter:acceptedCount.counter});
  // POST принят, но точный GET потерян: не разблокируем новый приём, GET по ключу безопасно восстанавливает.
  await page.locator('#addReceiptToggle').click();await generate.click();
  await page.locator('.r-product').selectOption(product);await page.locator('.r-qty').fill('1');dropReadback=true;
  await page.getByRole('button',{name:'Принять поступление',exact:true}).click();
  await page.locator('#rCheckReceipt').waitFor();
  assert.match(await page.locator('#receiptStatus').innerText(),/Принято: Внутренний/);
  const postsBeforeCheck=requests.filter(r=>r.method==='POST'&&r.path==='/api/inventory/receipts').length;
  await page.locator('#rCheckReceipt').click();await page.waitForFunction(()=>document.querySelector('#receiptStatus')?.textContent.includes('Подтверждено'));
  assert.equal(requests.filter(r=>r.method==='POST'&&r.path==='/api/inventory/receipts').length,postsBeforeCheck);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'История без overflow '+width);
  if (width === 1280) {
   const headers={authorization:'Bearer '+token,'content-type':'application/json'};
   const created=await fetch(base+'/api/inventory/products',{method:'POST',headers,body:JSON.stringify({name:'Тест: нехватка при списании',unit:'шт',tracking_mode:'manual'})});
   assert.equal(created.status,201);
   const shortageProduct=(await created.json()).id;
   assert.equal((await fetch(base+'/api/inventory/receipts',{method:'POST',headers,body:JSON.stringify({items:[{product_id:shortageProduct,qty:4}]})})).status,201);
   await page.reload();
   const productName='Тест: нехватка при списании';
   await page.locator('#productsList').getByText(productName,{exact:true}).waitFor();
   async function writeoff(qty) {
    await page.locator('#invShiftWriteoffBtn').click();
    await page.locator('.shift-product').selectOption(shortageProduct);
    await page.locator('.shift-qty').fill(String(qty));
    await page.locator('#invShiftForm button[type=submit]').click();
    await page.locator('#invShiftModal').waitFor({state:'hidden'});
   }
   await writeoff(10);
   assert.equal((await db.query('SELECT sum(qty_remaining)::int n FROM inventory.stock_lots WHERE product_id=$1',[shortageProduct])).rows[0].n,0);
   const outcome=page.locator('#invShiftResult');
   const partial=await outcome.innerText({timeout:1500});
   assert.match(partial,/списано 4 из 10 шт.*не хватило 6 шт/i);
   await writeoff(1);
   const empty=await outcome.innerText({timeout:1500});
   assert.match(empty,/списано 0 из 1 шт.*не хватило 1 шт/i);
   const manual=(await db.query("SELECT count(*)::int n,sum(qty)::int qty FROM inventory.stock_movements WHERE product_id=$1 AND source_type='manual_consumption'",[shortageProduct])).rows[0];
   assert.deepEqual(manual,{n:1,qty:-4});
   // Два submit до ответа не должны создавать две операции.
   const beforeDbl=requests.filter(r=>r.path==='/api/inventory/stock/consumption'&&r.method==='POST').length;
   await page.locator('#invShiftWriteoffBtn').click();
   await page.locator('.shift-product').selectOption(shortageProduct);
   await page.locator('.shift-qty').fill('1');
   await page.locator('#invShiftForm').evaluate(form=>{form.requestSubmit();form.requestSubmit();});
   await page.locator('#invShiftModal').waitFor({state:'hidden'});
   assert.equal(requests.filter(r=>r.path==='/api/inventory/stock/consumption'&&r.method==='POST').length,beforeDbl+1);
   // Смена поколения входа должна закрыть старую форму и скрыть её результат.
   await page.locator('#invShiftWriteoffBtn').click();
   await page.locator('.shift-product').selectOption(shortageProduct);
   await page.locator('.shift-qty').fill('1');
   await page.evaluate(()=>{
    localStorage.setItem('auth_session','test-next-session');
    window.dispatchEvent(new StorageEvent('storage',{key:'auth_session'}));
    document.querySelector('#invShiftForm').requestSubmit();
   });
   await page.locator('#invShiftModal').waitFor({state:'hidden'});
   assert.equal(await outcome.isVisible(),false);
   assert.equal(requests.filter(r=>r.path==='/api/inventory/stock/consumption'&&r.method==='POST').length,beforeDbl+1);
   // Десятичные партии: не показывать «не хватило 0» из-за float; лишние знаки не уходят в API.
   for (const qty of [0.001,0.009]) {
    assert.equal((await fetch(base+'/api/inventory/receipts',{method:'POST',headers,body:JSON.stringify({items:[{product_id:shortageProduct,qty}]})})).status,201);
   }
   await page.reload();
   await page.locator('#productsList').getByText(productName,{exact:true}).waitFor();
   await writeoff('0.01');
   assert.match(await outcome.innerText(),/списано 0,01 из 0,01 шт/i);
   assert.doesNotMatch(await outcome.innerText(),/не хватило/i);
   const beforeInvalid=requests.filter(r=>r.path==='/api/inventory/stock/consumption'&&r.method==='POST').length;
   await page.locator('#invShiftWriteoffBtn').click();
   await page.locator('.shift-product').selectOption(shortageProduct);
   await page.locator('.shift-qty').fill('1.0004');
   await page.locator('#invShiftForm button[type=submit]').click();
   assert.match(await page.locator('#invShiftError').innerText({timeout:1500}),/не более трёх знаков/i);
   assert.equal(requests.filter(r=>r.path==='/api/inventory/stock/consumption'&&r.method==='POST').length,beforeInvalid);
   console.log('PASS browser manual shortage: actual 4/10, then 0/1, one movement; double submit and stale form fenced; decimal precision');
  }
  assert.deepEqual(errors,[]);await page.close(); console.log('PASS built UI internal/manual, lost POST/reload/retry, lost readback/GET recovery '+width);
 }} finally {await browser.close();}
}
