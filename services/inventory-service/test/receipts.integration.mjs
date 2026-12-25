// Только отдельная локальная тестовая БД: production mount + настоящий JWT + PostgreSQL.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { randomUUID, createHash } from 'node:crypto';
import pg from 'pg';
import { SignJWT } from 'jose';
const url = new URL(process.env.INVENTORY_TEST_DATABASE_URL || '');
assert.equal(url.hostname, '127.0.0.1');
assert.match(url.pathname, /^\/samaya_internal_test$/);
const db = new pg.Pool({ connectionString: url.href });
const port = process.env.INVENTORY_TEST_PORT || '31583';
const secret = 'internal_receipts_test_secret_at_least_32_chars';
const company = randomUUID(), other = randomUUID(), user = randomUUID(), product = randomUUID(), foreignProduct = randomUUID(), warehouse = randomUUID(), foreignWarehouse = randomUUID(), foreignSupplier = randomUUID();
const migration = new URL('../../../database/migrations/090_inventory_internal_receipts.sql', import.meta.url);
let server;
async function token(company_id = company, role = 'owner', permissions) {
 return new SignJWT({ company_id, role, permissions, type:'access' }).setSubject(user).setProtectedHeader({alg:'HS256'}).setExpirationTime('1h').sign(new TextEncoder().encode(secret));
}
async function request(method, path, body, auth) {
 if (auth === undefined) auth = await token();
 const r = await fetch(`http://127.0.0.1:${port}/api/inventory/${path}`, {method, headers:{'content-type':'application/json', ...(auth ? {authorization:'Bearer '+auth}: {})}, ...(body ? {body:JSON.stringify(body)} : {})});
 return { status:r.status, data:await r.json() };
}
const payload = (extra = {}) => ({invoice_number_kind:'internal', request_key:randomUUID(), invoice_date:'2026-12-10',items:[{product_id:product, qty:2, unit_cost:3}],...extra});
async function counts() {
 return (await db.query(`SELECT (SELECT count(*)::int FROM inventory.supplier_invoices) invoices, (SELECT count(*)::int FROM inventory.stock_lots) lots, (SELECT count(*)::int FROM inventory.stock_movements) movements`)).rows[0];
}
try {
 await db.query('DROP SCHEMA IF EXISTS inventory CASCADE');
 // Миграция оповещений ссылается на реальные таблицы пользователей: тест сам готовит чистую БД.
 await db.query(await readFile(new URL('../../../database/init/01-create-schemas.sql', import.meta.url), 'utf8'));
 for (const name of ['001_users.sql','004_inventory.sql','010_inventory_tracking_mode.sql','098_inventory_low_stock_alerts.sql','099_inventory_low_stock_link_recipient.sql']) {
  await db.query(await readFile(new URL('../../../database/migrations/'+name,import.meta.url),'utf8'));
 }
 await db.query('INSERT INTO inventory.warehouses(id,company_id,name,is_default) VALUES($1,$2,\'Test\',true),($3,$4,\'Other\',true)',[warehouse,company,foreignWarehouse,other]);
 await db.query('INSERT INTO inventory.products(id,company_id,name) VALUES($1,$2,\'Test\'),($3,$4,\'Other\')',[product,company,foreignProduct,other]);
 await db.query('INSERT INTO inventory.suppliers(id,company_id,name) VALUES($1,$2,\'Other\')',[foreignSupplier,other]);
 // Старые номера, включая совпадающий префикс, не принадлежат внутреннему пространству.
 await db.query(`INSERT INTO inventory.supplier_invoices(company_id,warehouse_id,invoice_number) VALUES($1,$2,'ВН-20261210-000001'),($1,$2,'ВН-20261210-000001'),($1,$2,NULL)`,[company,warehouse]);
 const sql=await readFile(migration,'utf8'); await db.query(sql); await db.query(sql);
 const historical=(await db.query('SELECT invoice_number, invoice_number_kind FROM inventory.supplier_invoices ORDER BY invoice_number NULLS LAST')).rows;
 assert.deepEqual(historical,[{invoice_number:'ВН-20261210-000001',invoice_number_kind:'manual'},{invoice_number:'ВН-20261210-000001',invoice_number_kind:'manual'},{invoice_number:null,invoice_number_kind:'manual'}]);
 server=spawn(process.execPath,[new URL('../dist/index.js',import.meta.url).pathname],{env:{...process.env,NODE_ENV:'test',DATABASE_URL:url.href,PORT:port,JWT_SECRET:secret,CONSUME_WORKER_ENABLED:'false',LOG_LEVEL:'silent'},stdio:['ignore','ignore','pipe']});
 server.stderr.on('data',d=>process.stderr.write(d));
 for(let i=0;i<100;i++){try{if((await fetch(`http://127.0.0.1:${port}/health`)).ok)break;}catch{} await new Promise(r=>setTimeout(r,50));}
 const precisionBefore = await counts();
 const overprecision = [];
 for (const item of [{product_id:product,qty:100,unit_cost:0.014},{product_id:product,qty:1.0004,unit_cost:100}]) {
  const result = await request('POST','receipts',payload({items:[item]}));
  overprecision.push(result.status);
  if(result.status===400)assert.match(JSON.stringify(result.data),/не более [23] знаков/);
 }
 assert.deepEqual(overprecision,[400,400],'Цена >2 / количество >3 знаков не должны молча округляться в сохранённых партиях');
 assert.deepEqual(await counts(),precisionBefore,'Обе ошибки до любых записей');
 assert.equal((await db.query('SELECT count(*)::int n FROM inventory.receipt_requests')).rows[0].n,0);
 assert.equal((await db.query('SELECT count(*)::int n FROM inventory.receipt_number_counters')).rows[0].n,0);
 console.log('PASS precision exact HTTP cases 100 x 0.014 and 1.0004 x 100 rejected without writes');
 const first=await request('POST','receipts',payload());
 assert.equal(first.status,201,JSON.stringify(first));
 assert.equal(first.data.invoice.invoice_number_kind,'internal');
 assert.equal(first.data.invoice.invoice_number,'ВН-20261210-000001');
 assert.equal(first.data.lots.length,1);
 const persisted=(await db.query('SELECT * FROM inventory.supplier_invoices WHERE id=$1',[first.data.invoice.id])).rows[0];
 assert.equal(persisted.invoice_number,first.data.invoice.invoice_number);
 assert.equal((await db.query('SELECT sum(qty_remaining)::float8 qty FROM inventory.stock_lots')).rows[0].qty,2);
 const readback=await request('GET','receipts/'+first.data.invoice.id);
 assert.equal(readback.status,200);assert.equal(readback.data.invoice.id,first.data.invoice.id);
 await assert.rejects(db.query(`INSERT INTO inventory.supplier_invoices(company_id,warehouse_id,invoice_number,invoice_number_kind) VALUES($1,$2,$3,'internal')`,[company,warehouse,first.data.invoice.invoice_number]),{code:'23505'});
 console.log('PASS slice1 internal HTTP+PG persisted number, lots, exact readback, DB unique');
 const manual = await request('POST','receipts',payload({invoice_number_kind:'manual',invoice_number:'ВН-20261210-000001'}));
 assert.equal(manual.status,201); assert.equal(manual.data.invoice.invoice_number,'ВН-20261210-000001'); assert.equal(manual.data.invoice.invoice_number_kind,'manual');
 const legacy = await request('POST','receipts',{items:[{product_id:product,qty:1}]});
 assert.equal(legacy.status,201); assert.equal(legacy.data.invoice.invoice_number,null);
 assert.equal((await request('POST','receipts',payload({invoice_number:'REAL-123'}))).status,400,'Нельзя неявно перезаписать ручной номер');
 console.log('PASS slice2 manual preserved, NULL legacy, namespace collision, explicit mode');
 const before = await counts(), same = payload();
 const parallel = await Promise.all([request('POST','receipts',same),request('POST','receipts',same)]);
 assert.equal(parallel[0].status,201); assert.equal(parallel[1].status,201);
 assert.deepEqual(parallel[0].data,parallel[1].data,'Один ключ — та же накладная и партии');
 assert.deepEqual((await request('POST','receipts',same)).data,parallel[0].data);
 assert.equal((await request('POST','receipts',{...same,notes:'changed'})).status,409);
 assert.deepEqual(await counts(),Object.fromEntries(Object.entries(before).map(([k,v])=>[k,v+1])));
 const distinct = await Promise.all([request('POST','receipts',payload()),request('POST','receipts',payload())]);
 assert.notEqual(distinct[0].data.invoice.invoice_number,distinct[1].data.invoice.invoice_number);
 assert.equal((await request('GET','receipts/by-request/'+same.request_key)).data.invoice.id,parallel[0].data.invoice.id);
 console.log('PASS slice3 concurrent unique numbers, concurrent same-key + retry + conflict, exact counts');
 const guarded = await counts();
 assert.equal((await request('POST','receipts',payload(),null)).status,401);
 assert.equal((await request('POST','receipts',payload(),await token(company,'admin',{'inventory.view':true}))).status,403);
 assert.equal((await request('POST','receipts',payload(),await token(company,'master',{'inventory.manage':true}))).status,403);
 assert.equal((await request('GET','receipts/'+first.data.invoice.id,null,await token(other))).status,404);
 assert.equal((await request('GET','receipts/by-request/'+same.request_key,null,await token(other))).status,404);
 for (const extra of [{supplier_id:foreignSupplier},{warehouse_id:foreignWarehouse},{items:[{product_id:foreignProduct,qty:1}]},{items:[{product_id:product,qty:0}]},{items:[{product_id:product,qty:1,unit_cost:-1}]},{items:[{product_id:product,qty:1,expires_at:'2026-02-30'}]},{items:Array.from({length:501},()=>({product_id:product,qty:1}))}]) {
  assert.equal((await request('POST','receipts',payload(extra))).status,400,JSON.stringify(extra).slice(0,200));
 }
 assert.deepEqual(await counts(),guarded);
 const counterBefore=(await db.query('SELECT sum(last_number)::int n FROM inventory.receipt_number_counters')).rows[0].n;
 const requestsBefore=(await db.query('SELECT count(*)::int n FROM inventory.receipt_requests')).rows[0].n;
 // Вторая строка падает уже после записи первой партии и выделения номера.
 const failed=await request('POST','receipts',payload({items:[{product_id:product,qty:1},{product_id:product,qty:1e15}]}));
 assert.equal(failed.status,500);assert.deepEqual(await counts(),guarded);
 assert.equal((await db.query('SELECT sum(last_number)::int n FROM inventory.receipt_number_counters')).rows[0].n,counterBefore);
 assert.equal((await db.query('SELECT count(*)::int n FROM inventory.receipt_requests')).rows[0].n,requestsBefore);
 const cross=await request('POST','receipts',payload({company_id:company,items:[{product_id:foreignProduct,qty:1}],request_key:same.request_key}),await token(other));
 assert.equal(cross.status,201);assert.equal(cross.data.invoice.invoice_number,'ВН-20261210-000001');
 assert.equal((await db.query('SELECT company_id FROM inventory.supplier_invoices WHERE id=$1',[cross.data.invoice.id])).rows[0].company_id,other);
 const admin=await request('POST','receipts',payload({invoice_date:'2027-01-01'}),await token(company,'admin',{'inventory.manage':true}));
 assert.equal(admin.status,201);assert.equal(admin.data.invoice.invoice_number,'ВН-20270101-000001');
 const dated=await request('POST','receipts',payload({invoice_date:undefined}));
 assert.equal(dated.status,201);assert.equal(dated.data.invoice.invoice_date,(await db.query("SELECT (CURRENT_TIMESTAMP AT TIME ZONE 'Europe/Moscow')::date::text AS day")).rows[0].day);
 assert.ok((await request('GET','receipts')).data.items.some(i=>i.id===first.data.invoice.id&&i.invoice_number_kind==='internal'));
 const trace=await request('GET','stock/lots?product_id='+product);
 assert.equal(trace.data.items.find(i=>i.source_invoice_id===first.data.invoice.id).invoice_number,first.data.invoice.invoice_number);
 const collision=payload({items:[{product_id:product,qty:1},{product_id:product,qty:2}]});
 const conflictParallel=await Promise.all([request('POST','receipts',collision),request('POST','receipts',{...collision,notes:'conflict'})]);
 assert.deepEqual(conflictParallel.map(r=>r.status).sort(),[201,409]);
 const winning=conflictParallel.find(r=>r.status===201);
 const winningInput=conflictParallel[0].status===201?collision:{...collision,notes:'conflict'};
 assert.deepEqual((await request('POST','receipts',winningInput)).data,winning.data);
 const sharedKey=randomUUID();
 const across=await Promise.all([request('POST','receipts',payload({request_key:sharedKey,invoice_date:'2026-12-11'})),request('POST','receipts',payload({request_key:sharedKey,invoice_date:'2026-12-11',items:[{product_id:foreignProduct,qty:1}]}),await token(other))]);
 assert.deepEqual(across.map(r=>r.status),[201,201]);
 assert.equal(across[0].data.invoice.invoice_number,'ВН-20261211-000001');assert.equal(across[1].data.invoice.invoice_number,'ВН-20261211-000001');
 console.log('PASS slice4 tenant, RBAC production chain, validation, rollback including counter/request, dates, trace');
 // Канонические значения сохраняются точно, сумма совпадает с decimal произведениями в PG.
 for(const [items,total] of [
  [[{product_id:product,qty:100,unit_cost:0.01}],1],
  [[{product_id:product,qty:1.001,unit_cost:100}],100.1],
  [[{product_id:product,qty:0.1,unit_cost:0.05}],0.01],
  [[{product_id:product,qty:0.1,unit_cost:0.05},{product_id:product,qty:0.1,unit_cost:0.05}],0.01],
 ]){
  const body=payload({items});const result=await request('POST','receipts',body);assert.equal(result.status,201);
  assert.equal(result.data.invoice.total_amount,total);
  const canonical={request_key:body.request_key,invoice_number_kind:'internal',invoice_date:body.invoice_date,items};
  assert.deepEqual(result.data.request,{key:body.request_key,fingerprint:createHash('sha256').update(JSON.stringify(canonical)).digest('hex')});
  const saved=await request('GET','receipts/'+result.data.invoice.id);assert.equal(saved.status,200);
  assert.deepEqual(saved.data.invoice,result.data.invoice);
  const lots=await db.query('SELECT product_id,qty_received::float8 qty,unit_cost::float8 unit_cost FROM inventory.stock_lots WHERE source_invoice_id=$1 ORDER BY id',[result.data.invoice.id]);
  assert.deepEqual(lots.rows.map(({product_id,qty,unit_cost})=>({product_id,qty,unit_cost})),items);
  assert.equal((await db.query('SELECT round(sum(qty_received*unit_cost),2)::float8 amount FROM inventory.stock_lots WHERE source_invoice_id=$1',[result.data.invoice.id])).rows[0].amount,total);
  assert.deepEqual((await request('GET','receipts/by-request/'+body.request_key)).data,result.data);
 }
 console.log('PASS canonical precision/decimal sums/actual persisted lots/readback/journal fingerprint');
 const keylessBefore=await counts();
 const legacyBody={invoice_number_kind:'manual',invoice_number:'LEGACY-KEYLESS',items:[{product_id:product,qty:1,unit_cost:1}]};
 const keylessA=await request('POST','receipts',legacyBody),keylessB=await request('POST','receipts',legacyBody);
 assert.deepEqual([keylessA.status,keylessB.status],[201,201]);assert.notEqual(keylessA.data.invoice.id,keylessB.data.invoice.id);
 assert.deepEqual(await counts(),{invoices:keylessBefore.invoices+2,lots:keylessBefore.lots+2,movements:keylessBefore.movements+2});
 console.log('PASS explicit legacy manual keyless contract: two identical POSTs remain two genuine receipts');
 if (process.env.INVENTORY_BROWSER === '1') {
  const {runReceiptBrowser}=await import('../../frontend/test/inventory-receipt.browser.mjs');
  await runReceiptBrowser({db,token:await token(),base:`http://127.0.0.1:${port}`,product});
 }
} finally { server?.kill('SIGTERM'); await db.end(); }
