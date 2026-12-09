// Собранная форма + настоящий client-service/HTTP/PostgreSQL. Остальные API — фикстуры.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
const require = createRequire(new URL('../../client-service/package.json', import.meta.url));
const target = new URL(process.env.SAMAYA_TEST_DATABASE_URL || 'postgres://invalid');
assert.ok(['127.0.0.1', 'localhost'].includes(target.hostname) && target.port === '55447'
  && target.pathname === '/samaya_client_search_test', 'Только отдельная локальная БД');
process.env.DATABASE_URL = target.href;
process.env.JWT_SECRET = 'client_search_local_fixture_secret_32_characters';
process.env.NODE_ENV = 'test';
const express = require('express');
const { SignJWT } = require('jose');
const { pool } = require('./dist/db.js');
const router = require('./dist/clients.routes.js').default;
const { errorHandler } = require('./dist/middleware.js');
const { chromium } = await import(process.env.SAMAYA_PLAYWRIGHT_PATH || 'playwright');
const companyId = randomUUID(), clientId = randomUUID();
const name = 'Иванова Амина Ёлкина', phone = '79990000002';
const delays = new Map(), writes = [], searches = [];
let server, browser;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
try {
  await pool.query('INSERT INTO clients.clients(id,company_id,phone,full_name) VALUES($1,$2,$3,$4)', [clientId,companyId,phone,name]);
  await pool.query('INSERT INTO clients.clients(company_id,phone,full_name) VALUES($1,$2,$3)', [companyId,'79990000003','Белова Марина']);
  const token = await new SignJWT({ company_id: companyId, role: 'owner', type: 'access' })
    .setProtectedHeader({ alg: 'HS256' }).setSubject(randomUUID()).setExpirationTime('10m')
    .sign(new TextEncoder().encode(process.env.JWT_SECRET));
  const app = express();
  app.use((req,res,next) => {
    if (req.method === 'OPTIONS' || req.method === 'HEAD') return res.sendStatus(204);
    if (req.method !== 'GET') { writes.push(req.method+' '+req.path); return res.status(405).json({error:'Тест не создаёт записи'}); }
    next();
  });
  app.use('/api/clients', async (req,res,next) => {
    if (req.path === '/') {
      searches.push(req.query.search || '');
      await sleep(delays.get(req.query.search) || 0);
    }
    next();
  }, router);
  app.get('/api/salons/masters', (_req,res) => res.json({items:[{id:randomUUID(),display_name:'Тестовый врач',is_active:true,provides_services:true}]}));
  app.get('/api/*', (_req,res) => res.json({items:[]}));
  app.use(express.static(new URL('../dist/',import.meta.url).pathname));
  app.use(errorHandler);
  server = app.listen(0,'127.0.0.1');
  await new Promise(resolve => server.once('listening',resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({channel:'chrome',headless:true});
  for (const width of [320,393,768,1280]) {
    const page = await browser.newPage({viewport:{width,height:852},hasTouch:true,isMobile:width<768});
    const errors = []; page.on('pageerror',e=>errors.push(e.message));
    await page.addInitScript(({token})=>{
      localStorage.setItem('access_token',token);
      localStorage.setItem('user',JSON.stringify({id:'local-user',role:'owner',full_name:'Тест'}));
    },{token});
    await page.goto(base+'/#journal');
    await page.waitForFunction(()=>document.querySelector('#bMaster option[value]:not([value=""])'));
    const open = async () => {
      await page.locator(await page.locator('#addBookingToggle').isVisible()?'#addBookingToggle':'#journalFab').tap();
      await page.locator('#bClientSearch').waitFor({state:'visible'});
    };
    await open();
    const input=page.locator('#bClientSearch'), suggest=page.locator('#bClientSuggest');
    const items=page.locator('#bClientSuggest .client-suggest-item');
    for (const q of ['а','А','аМи','ИВ','ам ив','Ё','ё','+7 (999) 000-00-02','8 999 000 00 02','000002']) {
      await input.fill(''); await input.fill(q);
      await items.filter({hasText:name}).waitFor();
      assert.equal(await items.count(),1,`Точный выбор по ${q}`);
      const rect=await suggest.boundingBox();
      assert.ok(rect.x>=-1 && rect.x+rect.width<=width+1,`Выпадашка за экраном ${width}: ${JSON.stringify(rect)}`);
    }
    // Ответ A приходит после изменения ввода, но ДО отправки B (окно debounce).
    await input.fill(''); delays.set('а',120);
    let requested=page.waitForRequest(r=>new URL(r.url()).searchParams.get('search')==='а');
    await input.fill('а'); await requested; await input.fill('б');
    await sleep(180);
    assert.equal(await suggest.isVisible(),false,'Ответ A не показывается для нового B до debounce');
    await items.filter({hasText:'Белова Марина'}).waitFor();
    // Медленный A, быстрый B: старый ответ не заменяет уже показанный B.
    delays.set('а',650); await input.fill('');
    requested=page.waitForRequest(r=>new URL(r.url()).searchParams.get('search')==='а');
    await input.fill('а'); await requested; await input.fill('б');
    await items.filter({hasText:'Белова Марина'}).waitFor(); await sleep(500);
    assert.match(await suggest.innerText(),/Белова Марина/);
    assert.doesNotMatch(await suggest.innerText(),/Иванова/);
    // Выбор B, пока A ещё летит, не отменяется поздним ответом A.
    await input.fill('');
    requested=page.waitForRequest(r=>new URL(r.url()).searchParams.get('search')==='а');
    await input.fill('а'); await requested; await input.fill('б');
    await items.filter({hasText:'Белова Марина'}).waitFor();
    await items.filter({hasText:'Белова Марина'}).tap(); await sleep(600);
    assert.match(await input.inputValue(),/Белова Марина/);
    assert.equal(await suggest.isVisible(),false,'Ответ A не открывает выдачу после выбора B');
    // Очистка после отправки запроса не открывает список ответом из прошлого.
    await input.fill('');
    requested=page.waitForRequest(r=>new URL(r.url()).searchParams.get('search')==='а');
    await input.fill('а'); await requested; await input.fill(''); await sleep(800);
    assert.equal(await suggest.isVisible(),false);
    delays.clear();
    // Выбор существующего id заполняет поля; никаких POST клиента/записи.
    await input.fill('а'); await items.filter({hasText:name}).waitFor();
    await items.filter({hasText:name}).tap();
    assert.equal(await page.locator('#bPhone').inputValue(),phone);
    assert.equal(await page.locator('#bLastName').inputValue(),'Иванова');
    assert.equal(await page.locator('#bFirstName').inputValue(),'Амина');
    assert.equal(await page.locator('#bMiddleName').inputValue(),'Ёлкина');
    assert.equal(await page.locator('#bClientSelected [data-client-id]').getAttribute('data-client-id'),clientId);
    assert.equal(await suggest.isVisible(),false);
    await input.focus(); await sleep(350);
    assert.equal(await suggest.isVisible(),false,'Метка выбранного клиента не запускает новый поиск');
    // Blur в debounce отменяет отложенный поиск; повторный focus не закрывает новый список.
    await input.fill('а'); await page.locator('#bDate').focus(); await sleep(400);
    assert.equal(await suggest.isVisible(),false,'Blur не позволяет таймеру открыть список');
    await input.focus(); await items.filter({hasText:name}).waitFor();
    await page.locator('#bDate').focus(); await input.focus(); await sleep(220);
    assert.equal(await suggest.isVisible(),true,'Старый blur не закрывает новое поле');
    // Закрытие формы в debounce и при запросе в полёте.
    await input.fill('а');
    await page.locator('#addBookingClose').tap(); await sleep(400);
    assert.equal(await suggest.isVisible(),false);
    await open(); assert.equal(await input.inputValue(),'');
    assert.equal(await suggest.isVisible(),false);
    delays.set('а',650);
    requested=page.waitForRequest(r=>new URL(r.url()).searchParams.get('search')==='а');
    await input.fill('а'); await requested; await page.locator('#addBookingClose').tap();
    await sleep(800); await open();
    assert.equal(await input.inputValue(),'');
    assert.equal(await suggest.isVisible(),false,'Ответ не открывает выдачу в заново открытой форме');
    delays.clear();
    assert.deepEqual(errors,[]);
    console.log(JSON.stringify({width,passed:true,realHttpPg:true,selectedExistingId:true,searchVariants:10,races:true}));
    await page.close();
  }
  assert.deepEqual(writes,[],'Не должно быть создания дубликатов, записей или смен');
  assert.ok(!searches.includes(''),'Пустой ввод не запрашивает список клиентов');
  const left=await pool.query('SELECT count(*)::int AS n FROM clients.clients WHERE company_id=$1',[companyId]);
  assert.equal(left.rows[0].n,2);
} finally {
  if(browser) await browser.close();
  if(server) await new Promise(resolve=>server.close(resolve));
  await pool.query('DELETE FROM clients.clients WHERE company_id=$1',[companyId]);
  await pool.end();
}
