// Проверка касаний и геометрии фильтра; API — изолированные тестовые фикстуры.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const {chromium}=await import(process.env.SAMAYA_PLAYWRIGHT_PATH || 'playwright');
const browser=await chromium.launch({channel:'chrome',headless:true});
const dist=new URL('../dist/',import.meta.url).pathname;
const masters=[
 {id:'m1',display_name:'Балакеримова Зухра',position:'Врач-косметолог',is_active:true,provides_services:true},
 {id:'m2',display_name:'Магомедова Наида',position:'Врач-косметолог',is_active:true,provides_services:true},
 ...Array.from({length:12},(_,i)=>({id:'extra'+i,display_name:'Тестовый сотрудник '+i,position:'Врач-косметолог',is_active:true,provides_services:true})),
];
try {
 for(const width of [393,320,768,1280]) {
  const page=await browser.newPage({viewport:{width,height:852},hasTouch:true,isMobile:width<=768});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',async route=>{
   const u=new URL(route.request().url());
   if(u.hostname!=='samaya.test')return route.abort();
   if(u.pathname.startsWith('/api/')) {
    const data=u.pathname==='/api/salons/masters'?{items:masters}:{items:[]};
    return route.fulfill({json:data});
   }
   const file=u.pathname==='/'?'index.html':u.pathname.slice(1);
   try {const body=await readFile(dist+file);await route.fulfill({body,contentType:file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':file.endsWith('.html')?'text/html':'image/png'});}catch{await route.fulfill({status:404,body:''});}
  });
  await page.addInitScript(()=>{
   localStorage.setItem('access_token','e30.'+btoa(JSON.stringify({role:'owner',exp:4102444800}))+'.test');
   localStorage.setItem('user',JSON.stringify({id:'u1',role:'owner',full_name:'Тест'}));
  });
  await page.goto('http://samaya.test/#journal');
  await page.waitForFunction(total=>document.getElementById('jrnMastersCount')?.textContent===String(total),masters.length);
  await page.locator('#jrnMasterFilterTrigger').tap();
  const panel=page.locator('#jrnMasterFilterPanel');await panel.waitFor({state:'visible'});
  const rect=await panel.boundingBox();
  const check=await page.locator('[data-jmaster-cb="m1"]').boundingBox();
  console.log(JSON.stringify({width,panel:rect,checkbox:check}));
  assert.ok(rect.x>=0&&rect.x+rect.width<=width+1,`Список обрезан на ${width}px: ${JSON.stringify(rect)}`);
  assert.ok(check.x>=0&&check.x+check.width<=width,`Чекбокс вне экрана на ${width}px`);
  await page.locator('#jrnMfAll').tap();
  assert.equal(await page.locator('[data-jmaster-cb="m1"]').isChecked(),false);
  await page.locator('#jrnMfGroups [data-master-id="m1"] .sch-mf-name').tap();
  assert.equal(await page.locator('[data-jmaster-cb="m1"]').isChecked(),true,'Нажатие на имя должно выбрать сотрудника');
  assert.equal(await page.locator('[data-jmaster-cb="m2"]').isChecked(),false);
  assert.equal(await page.locator('.cal-master-head').count(),1);
  assert.match(await page.locator('#jrnMasterFilterLabel').innerText(),/Зухра/);
  await page.locator('#jrnMfGroups .sch-mf-group .sch-mf-name').tap();
  assert.equal(await page.locator('[data-jmaster-cb="m2"]').isChecked(),true,'Нажатие на группу выбирает её сотрудников');
  await page.locator('#jrnMfGroups [data-master-id="extra11"] .sch-mf-name').tap();
  assert.equal(await page.locator('[data-jmaster-cb="extra11"]').isChecked(),false,'Последний сотрудник доступен после прокрутки');
  assert.ok(await panel.evaluate(el=>el.scrollTop)>0,'Длинный список прокручивается');
  await page.locator('#journalDateLabel').tap();
  assert.equal(await panel.isVisible(),false,'Касание вне списка закрывает фильтр');
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({width,passed:true,selectionByName:true,selectionByGroup:true}));
  await page.close();
 }
} finally {await browser.close();}
