import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const {chromium}=await import(process.env.SAMAYA_PLAYWRIGHT_PATH||'playwright');
const browser=await chromium.launch({channel:'chrome',headless:true});
const dist=new URL('../dist/',import.meta.url).pathname;
try {
 for(const access of ['view','manage','none']){
  const page=await browser.newPage({viewport:{width:393,height:852}}),writes=[],errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('dialog',d=>{errors.push('native '+d.type());d.dismiss();});
  const template={id:'t1',title:'Тема',body:'Общий ответ',matcher:'Условие',enabled:true,autosend:false};
  await page.route('**/*',async route=>{
   const req=route.request(),u=new URL(req.url());if(u.hostname!=='samaya.test')return route.abort();
   if(u.pathname.startsWith('/api/')){
    if(req.method()!=='GET'&&u.pathname.startsWith('/api/salons/ai/templates'))writes.push(req.url());
    const data=u.pathname.endsWith('/scenario')?{template_id:'t1',version:1,variants:[{city:'moscow',matcher:'Только Москва',enabled:false,autosend:false,test_exempt:false,steps:[{type:'text',text:'Текст',after:'stop'}]}]}:u.pathname==='/api/salons/ai/templates'?{items:[template]}:{items:[]};
    return route.fulfill({json:data});
   }
   const file=u.pathname==='/'?'index.html':u.pathname.slice(1);
   try{await route.fulfill({body:await readFile(dist+file),contentType:file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':'text/html'});}catch{await route.fulfill({status:404,body:''});}
  });
  await page.addInitScript(access=>{
   const claims={role:'admin',permissions:{'ai.view':access!=='none','ai.manage':access==='manage'},exp:4102444800};
   localStorage.setItem('access_token','e30.'+btoa(JSON.stringify(claims))+'.test');localStorage.setItem('user',JSON.stringify({id:'u1',...claims}));
  },access);
  await page.goto('http://samaya.test/#aiassistant');
  if(access==='none'){
   await page.waitForLoadState('networkidle');
   assert.equal(await page.locator('.view-aiassistant').isVisible(),false);
  }else{
   await page.locator('.ai-tpl-edit').click();
   const modal=page.locator('[data-scenario-modal]');await modal.locator('[data-field="matcher"]').waitFor();
   assert.equal(await modal.locator('[data-gate]').count(),0,'Общие gates только владельцу');
   assert.equal(await modal.locator('[data-mode="all"]').isEnabled(),false,'Одобрение всем только владельцу, не ai.manage');
   assert.equal(await page.locator('#aiTplAddBtn').isVisible(),access==='manage');
   assert.equal(await modal.locator('[data-field="matcher"]').isEditable(),access==='manage');
   if(access==='manage'){
    await modal.locator('[data-field="matcher"]').fill('Правка');
    await page.mouse.click(1,1);
    await modal.getByRole('button',{name:'Продолжить редактирование'}).click();
    await modal.locator('[data-city="unknown"]').click();
    await modal.getByRole('button',{name:'Создать пустой черновик'}).click();
    await modal.getByRole('button',{name:'+ Шаг'}).click();
    await modal.locator('[data-step-field="type"]').selectOption('handoff');
    assert.equal(await modal.locator('[data-step-field="after"]').inputValue(),'stop');
    await modal.getByRole('button',{name:'Обкатка',exact:true}).click();
    assert.match(await modal.locator('[data-mode-display]').innerText(),/черновик/,'Handoff нельзя выпустить в авто');
    await modal.getByRole('button',{name:'Черновик',exact:true}).click();
    await page.keyboard.press('Escape');
    await modal.getByRole('button',{name:'Отбросить изменения'}).click();
   }else{
    assert.equal(await modal.locator('[data-add]').isEnabled(),false);
    assert.equal(await modal.locator('[data-save]').isEnabled(),false);
    await modal.locator('[data-city="common"]').click();
    assert.equal(await modal.locator('[data-create]').isEnabled(),false);
    await modal.locator('[data-close]').first().focus();await page.keyboard.press('Shift+Tab');
    assert.equal(await modal.locator('[data-close]').last().evaluate(e=>e===document.activeElement),true);
    await page.keyboard.press('Escape');
   }
   assert.equal(await modal.count(),0);
  }
  assert.deepEqual(writes,[]);assert.deepEqual(errors,[]);
  await page.close();console.log('PASS permissions '+access);
 }
}finally{await browser.close();}
