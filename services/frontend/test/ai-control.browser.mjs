// Проверка касаний и геометрии фильтра; API — изолированные тестовые фикстуры.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const {chromium}=await import(process.env.SAMAYA_PLAYWRIGHT_PATH || 'playwright');
const browser=await chromium.launch({channel:'chrome',headless:true});
const dist=new URL('../dist/',import.meta.url).pathname;
try {
 for(const width of [320,393,768,1280]) {
  const page=await browser.newPage({viewport:{width,height:852},hasTouch:true,isMobile:width<=768});
  page.setDefaultTimeout(3000);
  const writes=[],errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  const base={enabled:true,retired:false,aliases:[],replacement_key:null,links:[],draft_count:0,archived_count:0};
  const state={can_manage:true,test_mode:true,test_count:2,
   welcome:{enabled:false,first_only:true,approved:false,available:true,body:'Здравствуйте!'},
   templates:['direct','part','survey','manual'].map(kind=>({topic:kind,title:'Тема '+kind,kind,enabled:true,autosend:true,audience:'Только тестовые',shortcut:null})),
   services:[{...base,zone_key:'old',title:'Прежняя',enabled:false,links:[{topic:'part',title:'Связанный',field:'body'}],archived_count:3},
    {...base,zone_key:'a',title:'Услуга А',aliases:['Первое'],draft_count:2},
    {...base,zone_key:'b',title:'Услуга Б',archived_count:1}]};
  const path='/api/salons/ai/control';
  await page.route('**/*',async route=>{
   const req=route.request(),u=new URL(req.url());
   if(u.hostname!=='samaya.test')return route.abort();
   if(u.pathname===path+'/welcome'){
    writes.push([req.method(),req.postDataJSON()]);
    Object.assign(state.welcome,req.postDataJSON(),{approved:true});
    return route.fulfill({json:{ok:true}});
   }
   if(u.pathname===path+'/retire'){
    const body=req.postDataJSON();
    writes.push([req.method(),body]);
    if(writes.length===2)return route.fulfill({status:409,json:{error:'alias_conflict'}});
    Object.assign(state.services[1],{retired:true,enabled:false,replacement_key:body.replacement_key,archived_count:2,draft_count:0});
    return route.fulfill({json:{ok:true}});
   }
   if(u.pathname===path)return route.fulfill({json:state});
   if(u.pathname.startsWith('/api/'))return route.fulfill({json:{items:[]}});
   const file=u.pathname==='/'?'index.html':u.pathname.slice(1);
   try {const body=await readFile(dist+file);await route.fulfill({body,contentType:file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':file.endsWith('.html')?'text/html':'image/png'});}catch{await route.fulfill({status:404,body:''});}
  });
  await page.addInitScript(()=>{
   localStorage.setItem('access_token','e30.'+btoa(JSON.stringify({role:'owner',exp:4102444800}))+'.test');
   localStorage.setItem('user',JSON.stringify({id:'u1',role:'owner',full_name:'Тест'}));
  });
  await page.goto('http://samaya.test/#aiassistant');
  const tab=page.locator('[data-ai-tab="control"]'),panel=page.locator('#aiTabControl');
  await tab.tap();
  await panel.getByText('Услуга А',{exact:true}).waitFor();
  for(const label of ['Только тестовые','Автоответ','Часть ответа','Опросник','Вручную','Отключена','Связанный','В архиве: 4','Meta: не проверено'])
   assert.ok((await panel.innerText()).includes(label),label);
  const fits=async()=>assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1&&el.getBoundingClientRect().right<=innerWidth+1),`Переполнение ${width}`);
  await fits();
  assert.match(await panel.innerText(),/Связанный · Текст · Часть ответа/);
  const button=name=>panel.getByRole('button',{name,exact:true});
  const days=panel.getByLabel('Пауза, дней');
  assert.equal(await days.count(),0);
  assert.match(await panel.innerText(),/Только при первом обращении/);
  await panel.getByLabel('Разрешить всем').tap();
  assert.equal(await panel.getByLabel('Текст приветствия').isEditable(),false);
  await button('Сохранить приветствие').tap();
  await panel.getByText('Текст утверждён',{exact:true}).waitFor();
  assert.deepEqual(writes,[['PUT',{enabled:true,body:'Здравствуйте!'}]]);
  assert.equal(await days.count(),0);
  const service=panel.locator('.aic-row').filter({hasText:'Услуга А'});
  const retire=service.getByRole('button',{name:'Снять с продажи',exact:true});
  await retire.tap();
  await button('Отмена').tap();
  assert.equal(writes.length,1);
  await retire.tap();
  const replacement=service.getByLabel('Замена');
  assert.deepEqual(await replacement.locator('option').allTextContents(),['Без замены','Услуга Б']);
  await replacement.selectOption('b');
  await service.getByLabel('Другие названия').fill('Первое\n Второе ');
  await fits();
  await button('Подтвердить снятие').tap();
  await service.getByText(/Конфликт/).waitFor();
  assert.match(await service.innerText(),/Конфликт названий/);
  assert.equal(await replacement.inputValue(),'b');
  await button('Подтвердить снятие').tap();
  await service.getByText('Снята с продажи').waitFor();
  assert.match(await service.innerText(),/Замена: Услуга Б/);
  assert.match(await panel.innerText(),/В архиве: 6/);
  assert.equal(await retire.count(),0);
  assert.deepEqual(writes.slice(1),Array(2).fill(['POST',{zone_key:'a',aliases:['Первое','Второе'],replacement_key:'b',confirm:true}]));
  state.can_manage=false;
  await button('Обновить').tap();
  await panel.getByText('Только просмотр').waitFor();
  assert.equal(await panel.locator('input,textarea,select').count(),0);
  assert.equal(await button('Снять с продажи').count(),0);
  assert.deepEqual(errors,[]);
  console.log(width,'OK');
  await page.close();
 }
} finally {await browser.close();}
