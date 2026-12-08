import { escapeHtml as esc } from './modules/utils.js';
const CITIES={moscow:'Москва',kaspiysk:'Каспийск',unknown:'Город неизвестен',common:'Общий'};
const clone=x=>JSON.parse(JSON.stringify(x));
// Источник прав — сервер; клиентское ограничение только убирает недоступные действия.
export async function openScenarioSettings({template,api,canManage,isOwner=false,upload,thumb,reload,editTemplate,getTestMode}) {
 const opener=document.activeElement,overlay=document.createElement('div');
 const path=`/api/salons/ai/templates/${encodeURIComponent(template.id)}/scenario`;
 let snapshot=null,variants=[],city='common',busy=false,pending=null,prices=[],uncertain=false,importPreview=null;
 let testMode=null;
 const policyText=()=>testMode===true?'Общая обкатка включена: без одобрения «Всем» действует только белый список.':testMode===false?'Общая обкатка выключена: выбор «Только тестовым аккаунтам» не ограничивает отправки белым списком. Включите общую обкатку в настройках канала.':'Общий режим обкатки неизвестен: ограничение тестовыми аккаунтами не подтверждено. Проверьте настройки канала.';
 const parentReady=()=>template.enabled&&template.autosend;
 const importLabel=()=>parentReady()&&testMode===true?'Сохранить текущий ответ в обкатке':'Использовать текущий ответ';
 function emptyMarkup(locked){
  const common=city==='common'&&!variants.length;
  return `<section class="scenario-empty"><h3>${CITIES[city]}</h3>${common?`<p>Один общий ответ, без разделения по городам</p><pre>${esc(template.body||'')}</pre><button type="button" class="btn-ghost" data-edit-body${locked}>Изменить текст</button>${template.topic==='price'?'<p class="hint">Это заготовка ответа, не рассчитанная цена. Итоговая сумма берётся из действующего прайса.</p>':''}<p class="hint">Условия: ${esc(template.matcher||'')}</p>${importPreview?.eligible===true?`<ol><li>${esc(importLabel())} — текст и условия перенесутся автоматически.</li><li>После сохранения владелец может отдельно выбрать «Всем», подтвердить и сохранить одобрение.</li></ol>`:''}${!parentReady()?'<p class="hint">Автоматические ответы запрещены общими ограничениями шаблона. Перенос не включает шаблон и автоотправку.</p>':''}<p class="hint">${esc(importPreview?.message||'Проверка переноса текущего ответа недоступна. Закройте и откройте окно заново.')}</p>${(Array.isArray(importPreview?.warnings)?importPreview.warnings:[]).filter(w=>typeof w==='string').map(w=>`<p class="hint">${esc(w)}</p>`).join('')}${importPreview?.eligible===true?`<button class="btn-primary" type="button" data-import${locked}>${esc(importLabel())}</button>`:''}`:'<p>Вариант не настроен. Ответ другого города не подставляется.</p>'}${common?'<details><summary>Создать новый сценарий вручную</summary><p class="hint">После сохранения новый сценарий заменит текущую обработку ответа. Текст и условия не переносятся.</p>':''}<p class="hint">Создаётся пустой выключенный черновик. ${city==='moscow'?'Для Москвы нет нового утверждённого текста.':city==='common'?'Для общего ответа задайте собственные условия и шаги.':`Для варианта «${CITIES[city]}» задайте собственные условия и шаги.`}</p><button class="btn-ghost" type="button" data-create${locked}>Создать пустой черновик</button>${common?'</details>':''}</section>`;
 }
 const options=(values,selected)=>Object.entries(values).map(([key,title])=>`<option value="${esc(key)}"${key===selected?' selected':''}>${esc(title)}</option>`).join('');
 function stepMarkup(s,i){
  return `<article class="scenario-step" data-index="${i}"><div class="scenario-step-head"><strong>Шаг ${i+1}</strong><button type="button" class="btn-ghost btn-xs" data-move="-1"${i===0?' disabled':''}>Выше</button><button type="button" class="btn-ghost btn-xs" data-move="1"${i===current().steps.length-1?' disabled':''}>Ниже</button><button type="button" class="btn-ghost btn-xs" data-remove>Удалить шаг</button></div><label>Тип шага<select data-step-field="type">${options({text:'Текст',question:'Вопрос',photo:'Фото',price:'Цена из прайса',handoff:'Передать администратору'},s.type)}</select></label>${s.type==='photo'?`<div class="scenario-media"><span>${esc(s.asset||'Фото не выбрано')}</span>${s.asset?`<img alt="Фото шага" data-asset="${esc(s.asset)}">`:''}<label>Загрузить фото<input type="file" accept="image/jpeg,image/png,image/webp" data-upload></label><p class="hint">JPG, PNG, WEBP до 25 МБ. Загрузка не меняет ответ до сохранения.</p></div>`:s.type==='price'?`<label>Зона из действующего прайса<select data-step-field="zone_key"><option value="">Выберите зону</option>${prices.map(z=>`<option value="${esc(z.zone_key)}"${z.zone_key===s.zone_key?' selected':''}>${esc(z.title)}</option>`).join('')}</select></label><p class="hint">Сумма берётся сервером из актуального включённого прайса. При неизвестном городе сначала нужен доставленный вопрос о городе.</p><label>Обёртка ответа (необязательно, {price})<textarea maxlength="1000" data-step-field="text" rows="2">${esc(s.text||'')}</textarea></label>`:`<label>Текст<textarea maxlength="1000" rows="3" data-step-field="text">${esc(s.text||'')}</textarea></label>`}${s.type==='question'?`<label>Ожидаемое поле<select data-step-field="expected">${options({none:'Не задано',city:'Город',zone:'Зона',weight:'Вес'},s.expected||'none')}</select></label>`:''}<label>После шага<select data-step-field="after"${s.type==='handoff'?' disabled':''}>${options({auto:'Следующий сразу',reply:'Дождаться ответа',city:'Дождаться города',stop:'Завершить'},s.after)}</select></label></article>`;
 }
 const dirty=()=>snapshot&&JSON.stringify(snapshot.variants)!==JSON.stringify(variants);
 const current=()=>variants.find(v=>v.city===city);
 overlay.className='scenario-backdrop';
 overlay.innerHTML='<section data-scenario-modal role="dialog" aria-modal="true" aria-labelledby="scenarioTitle" tabindex="-1"><header><div><span class="hint">Настройки ответа</span><h2 id="scenarioTitle"></h2></div><button type="button" class="btn-ghost" data-close aria-label="Закрыть">×</button></header><main data-content>Загрузка…</main><div data-confirm role="region" aria-label="Подтверждение" hidden></div><footer><span data-message role="status" aria-live="polite"></span><button type="button" class="btn-ghost" data-close>Закрыть</button><button type="button" class="btn-primary" data-save disabled>Сохранить</button></footer></section>';
 const modal=overlay.firstElementChild,content=overlay.querySelector('[data-content]'),message=overlay.querySelector('[data-message]'),confirmBox=overlay.querySelector('[data-confirm]'),save=overlay.querySelector('[data-save]');
 overlay.querySelector('h2').textContent=template.title;
 document.body.append(overlay);
 const previousOverflow=document.body.style.overflow;
 document.body.style.overflow='hidden';
 const status=text=>{message.textContent=text;};
 function setBusy(value){busy=value;content.inert=value||uncertain;save.disabled=value||uncertain||!canManage||!dirty();if(value)modal.focus();}
 const close=()=>{overlay.remove();document.body.style.overflow=previousOverflow;const target=opener?.isConnected?opener:[...document.querySelectorAll('.ai-tpl-edit')].find(e=>e.dataset.id===template.id);target?.focus({preventScroll:true});};
 function ask(text,label,action){
  if(busy||uncertain)return;
  pending=action;confirmBox.hidden=false;content.inert=true;save.disabled=true;
  confirmBox.innerHTML=`<p>${esc(text)}</p><button class="btn-danger-outline" type="button" data-yes>${esc(label)}</button> <button class="btn-ghost" type="button" data-no>Продолжить редактирование</button>`;
  confirmBox.querySelector('[data-yes]').onclick=()=>{const fn=pending;dismiss();fn();};
  confirmBox.querySelector('[data-no]').onclick=dismiss;
  confirmBox.querySelector('[data-no]').focus();
 }
 function dismiss(){pending=null;confirmBox.hidden=true;setBusy(busy);modal.focus();}
 function requestClose(){if(busy)return;if(uncertain){close();return;}if(dirty())ask('Есть несохранённые изменения. Отбросить их?','Отбросить изменения',close);else close();}
 overlay.querySelectorAll('[data-close]').forEach(b=>b.onclick=requestClose);
 overlay.onclick=e=>{if(e.target===overlay)requestClose();};
 overlay.onkeydown=e=>{
  if(e.key==='Escape'){e.preventDefault();e.stopPropagation();if(pending)dismiss();else requestClose();}
  if(e.key==='Tab'){
   const els=[...modal.querySelectorAll('button:not(:disabled),input:not(:disabled),textarea:not(:disabled),select:not(:disabled)')].filter(e=>e.getClientRects().length&&!e.closest('[inert]'));
   const first=els[0],last=els.at(-1);
   if(e.shiftKey&&(document.activeElement===first||document.activeElement===modal)){e.preventDefault();last?.focus();}
   else if(!e.shiftKey&&(document.activeElement===last||document.activeElement===modal)){e.preventDefault();first?.focus();}
  }
 };
 modal.focus();
 function updatePreview(){
  const box=content.querySelector('[data-preview]'),v=current();if(!box||!v)return;
  box.innerHTML=`<h3>Как выглядит ответ</h3><p class="hint">Предпросмотр структуры, не решение ассистента. Тему определяет Jev.</p><div class="scenario-preview-condition">${esc(v.matcher||'Задайте условия ответа')}</div>${v.steps.map((s,i)=>`<div class="scenario-preview-part"><span class="hint">${i+1} · ${esc({text:'Текст',question:'Вопрос',photo:'Фото',price:'Цена из актуальной БД',handoff:'Администратор'}[s.type]||s.type)}</span>${s.type==='photo'?`<div>Фото: ${esc(s.asset||'не выбрано')}</div>`:s.type==='price'?`<div>Сумма из актуального включённого прайса: ${esc(prices.find(p=>p.zone_key===s.zone_key)?.title||s.zone_key||'зона не выбрана')}</div>`:`<div>${esc(s.text||'Текст не задан')}</div>`}<small class="hint">${esc({auto:'Далее сразу',reply:'Ожидание ответа',city:'Ожидание города',stop:'Завершение'}[s.after]||'')}</small></div>`).join('')}<p class="hint">${!parentReady()?'Автоматические ответы запрещены общими ограничениями шаблона.':!v.enabled||!v.autosend?'Черновик — не отправляется автоматически.':v.test_exempt?'Одобрен для всех; общие ограничения по-прежнему обязательны.':policyText()}</p>`;
 }
 function updateMode(){
  const v=current();if(!v)return;const mode=!v.enabled||!v.autosend?'draft':v.test_exempt?'all':'test';
  const display=content.querySelector('[data-mode-display]');if(display)display.textContent='Режим: '+{draft:'черновик',test:'обкатка',all:'всем'}[mode];
  content.querySelectorAll('input[name="scenario-audience"]').forEach(r=>{r.checked=(r.value==='all')===v.test_exempt;});
  content.querySelectorAll('[data-mode]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.mode===mode)));
 }
 function changed(){status('Не сохранено');save.disabled=!canManage||busy||uncertain||!dirty();updatePreview();updateMode();}
 function demote(){
  const v=current(),old=snapshot.variants.find(x=>x.city===city);
  if(v.test_exempt||old?.test_exempt){v.enabled=false;v.autosend=false;v.test_exempt=false;status('Изменённый выпущенный вариант возвращён в черновик. Нужно повторное одобрение.');}
 }
 function render(){
  save.disabled=!canManage||busy||uncertain||!dirty();
  const v=current(),locked=!canManage||busy||uncertain?' disabled':'';
  content.innerHTML=`<div class="scenario-gates"><strong>Общие ограничения шаблона</strong><p>Включён: ${template.enabled?'да':'нет'} · Автоотправка: ${template.autosend?'да':'нет'}</p><p class="hint">Оба ограничения обязательны для любого города. Исключение снимает только белый список выбранного варианта, когда общая обкатка включена.</p>${isOwner?`<div class="scenario-mode-actions"><button type="button" class="btn-ghost btn-sm" data-gate="enabled">${template.enabled?'Выключить шаблон':'Включить шаблон'}</button><button type="button" class="btn-ghost btn-sm" data-gate="autosend">${template.autosend?'Запретить автоотправку':'Разрешить автоотправку'}</button></div>`:''}</div><div class="scenario-tabs" role="tablist" aria-label="Город" title="Общий применяется только как единственный вариант. Раздельные города его не наследуют.">${Object.entries(CITIES).map(([key,title])=>`<button type="button" role="tab" aria-selected="${key===city}" data-city="${key}">${title}${variants.some(v=>v.city===key)?' •':''}</button>`).join('')}</div>${!v?emptyMarkup(locked):`<div class="scenario-grid"><fieldset class="scenario-editor"${locked}><legend>${CITIES[city]}</legend>${city==='common'?'<p class="hint">Один общий ответ, без разделения по городам</p>':''}<label>Независимые условия ответа<textarea data-field="matcher" rows="3" maxlength="4000">${esc(v.matcher)}</textarea></label><div class="scenario-mode" data-mode-display>Режим: ${!v.enabled||!v.autosend?'черновик':v.test_exempt?'всем':'обкатка'}</div><div class="scenario-mode-actions"><button type="button" class="btn-ghost" data-mode="draft">Черновик</button><button type="button" class="btn-ghost" data-mode="test">Обкатка</button><button type="button" class="btn-ghost" data-mode="all"${isOwner?'':' disabled title="Одобрение доступно только владельцу"'}>Всем</button></div><div data-steps>${v.steps.map(stepMarkup).join('')}</div><button class="btn-ghost" type="button" data-add>+ Шаг</button><button class="btn-ghost" type="button" data-delete-variant>Удалить вариант</button></fieldset><aside class="scenario-preview" data-preview></aside></div>`}`;
  content.insertAdjacentHTML('afterbegin',`<fieldset class="scenario-audience" role="group" aria-label="Кому отвечать"${locked}><legend>Кому отвечать</legend><p class="hint">${esc(policyText())}</p><label><input type="radio" name="scenario-audience" value="test"${!v?.test_exempt?' checked':''}> Только тестовым аккаунтам</label><label><input type="radio" name="scenario-audience" value="all"${v?.test_exempt?' checked':''}${!isOwner||(!v&&(city!=='common'||variants.length||importPreview?.eligible!==true))?' disabled':''}> Всем</label><p class="hint">Выбор аудитории не включает шаблон и автоотправку.</p>${!v?`<p class="hint">${city==='common'&&!variants.length?(importPreview?.eligible===true?'Для «Всем» сначала перенесите текущий ответ (шаг 1), затем отдельно подтвердите сохранённую редакцию (шаг 2).':esc(importPreview?.message||'Доступность аудитории не подтверждена.')):'Аудитория недоступна: вариант этого города ещё не создан. Создайте сценарий вручную.'}</p>`:''}</fieldset>`);
  content.querySelector('[value="test"]').onchange=()=>{if(!canManage||busy||uncertain)return;if(v){v.test_exempt=false;changed();}render();};
  content.querySelector('[value="all"]').onchange=()=>{
   if(!canManage||!isOwner||busy||uncertain)return;
   if(!v){
    render();if(city!=='common'||variants.length||importPreview?.eligible!==true)return;
    ask('Шаг 1 из 2. Сначала сохраните текущий ответ без одобрения «Всем». После проверенного чтения отдельно выберите «Всем», подтвердите и сохраните. Автоотправка не включается.','Подтвердить перенос',importCurrent);return;
   }
   v.test_exempt=false;render();
   const old=snapshot.variants.find(x=>x.city===city);
   if(!old||JSON.stringify({...old,enabled:false,autosend:false,test_exempt:false})!==JSON.stringify({...v,enabled:false,autosend:false,test_exempt:false})){status('Сначала сохраните изменённый вариант в черновике или обкатке, затем одобрите отдельно.');return;}
   ask(`Шаг 2 из 2. Одобрить сохранённую редакцию «${CITIES[city]}» для всех? Включение шаблона и автоотправка не изменятся.`,'Одобрить этот вариант',()=>{v.test_exempt=true;changed();render();modal.focus();});
  };
  updatePreview();updateMode();
  content.insertAdjacentHTML('beforeend',`<div class="scenario-tools"><button type="button" class="btn-ghost" data-edit-template${locked}>Название, условия и общий текст</button><button type="button" class="btn-danger-outline" data-delete-template${locked}>Удалить шаблон</button></div>`);
  content.querySelector('[data-edit-body]')?.addEventListener('click',()=>{
   if(!canManage||busy||uncertain)return;
   const go=()=>{close();editTemplate?.({focusBody:true});};if(dirty())ask('Отбросить изменения сценария и открыть общие поля?','Открыть без сохранения',go);else go();
  });
  content.querySelector('[data-edit-template]').onclick=()=>{
   if(!canManage||busy||uncertain)return;
   const go=()=>{close();editTemplate?.();};if(dirty())ask('Отбросить изменения сценария и открыть общие поля?','Открыть без сохранения',go);else go();
  };
  content.querySelector('[data-delete-template]').onclick=()=>{
   if(!canManage||busy||uncertain)return;
   ask('Удалить весь шаблон со всеми городскими вариантами? Это действие нельзя отменить.','Удалить весь шаблон',async()=>{
    setBusy(true);render();status('Удаляю…');
    try{
     const r=await api('DELETE',path.replace(/\/scenario$/,''));if(!r.ok)throw new Error(r.data?.error||'Не удалось удалить');
     const fresh=await api('GET','/api/salons/ai/templates');if(!fresh.ok||!Array.isArray(fresh.data?.items)||fresh.data.items.some(t=>t.id===template.id))throw new Error('Удаление не подтверждено повторным чтением');
     await reload?.();setBusy(false);close();document.getElementById('aiTplAddBtn')?.focus();
    }catch(e){setBusy(false);render();modal.focus();status(e.message);}
   });
  };
  content.querySelectorAll('[data-city]').forEach(b=>b.onclick=()=>{city=b.dataset.city;render();modal.focus();});
  content.querySelector('[data-import]')?.addEventListener('click',()=>{
   if(!canManage||busy||uncertain||dirty()||variants.length||importPreview?.eligible!==true)return;
   ask(`${importLabel()}? Текст и условия будут перенесены без изменения общих ограничений. Одобрение «Всем» не включается.`,'Подтвердить перенос',importCurrent);
  });
  content.querySelector('[data-create]')?.addEventListener('click',()=>{
   if(!canManage||busy||uncertain)return;variants.push({city,matcher:'',enabled:false,autosend:false,test_exempt:false,steps:[]});changed();render();
  });
  content.querySelector('[data-delete-variant]')?.addEventListener('click',()=>{
   if(!canManage||busy||uncertain)return;
   ask(variants.length===1?'Удалить последний вариант? После сохранения снова начнёт действовать общий legacy-ответ с прежними ограничениями.':'Удалить вариант? Другие города останутся без изменений.','Удалить этот вариант',()=>{variants=variants.filter(x=>x.city!==city);changed();render();modal.focus();});
  });
  content.querySelectorAll('[data-gate]').forEach(b=>b.onclick=()=>{
   if(!isOwner||busy||uncertain)return;if(dirty()){status('Сначала сохраните или отбросьте изменения сценария.');return;}
   const field=b.dataset.gate,value=!template[field];
   ask(`Изменить общее ограничение «${field==='enabled'?'Включён':'Автоотправка'}» на «${value?'да':'нет'}»? Оно действует на все города; обкатка и одобрения не изменяются.`,'Изменить общее ограничение',async()=>{
    setBusy(true);render();status('Сохраняю общее ограничение…');
    try{
     const r=await api('PUT',path.replace(/\/scenario$/,''),{[field]:value});if(!r.ok)throw new Error(r.data?.error||'Не удалось изменить');
     const fresh=await api('GET','/api/salons/ai/templates');const t=fresh.ok&&fresh.data?.items?.find(t=>t.id===template.id);
     if(!t||t[field]!==value)throw new Error('Не удалось подтвердить ограничение повторным чтением');
     Object.assign(template,t);await reload?.();setBusy(false);render();modal.focus();status('Общее ограничение сохранено');
    }catch(e){setBusy(false);render();modal.focus();status(e.message);}
   });
  });
  content.querySelector('[data-add]')?.addEventListener('click',()=>{if(!canManage||busy||uncertain)return;demote();v.steps.push({type:'text',text:'',after:'auto'});changed();render();});
  content.querySelector('[data-field="matcher"]')?.addEventListener('input',e=>{if(!canManage||busy||uncertain)return;demote();v.matcher=e.target.value;changed();});
  content.querySelectorAll('[data-step-field]').forEach(el=>el.addEventListener(el.tagName==='SELECT'?'change':'input',()=>{
   if(!canManage||busy||uncertain)return;demote();const i=Number(el.closest('[data-index]').dataset.index),field=el.dataset.stepField;
   if(field==='type'){
    const type=el.value;v.steps[i]={type,after:type==='handoff'?'stop':'auto',...(type==='question'?{text:'',expected:'none'}:type==='photo'?{}:type==='price'?{zone_key:''}:{text:''})};
    if(type==='handoff'){v.enabled=false;v.autosend=false;v.test_exempt=false;}
    changed();render();modal.focus();
   }else{v.steps[i][field]=el.value;changed();}
  }));
  content.querySelectorAll('[data-mode]').forEach(b=>b.onclick=()=>{
   if(!canManage||busy||uncertain)return;
   const mode=b.dataset.mode;
   if(mode!=='draft'&&v.steps.some(s=>s.type==='handoff')){status('Передача администратору работает только в черновике, без автоотправки.');return;}
   const apply=()=>{v.enabled=mode!=='draft';v.autosend=mode!=='draft';v.test_exempt=mode==='all';changed();render();modal.focus();};
   if(mode==='all'){
    if(!isOwner){status('Одобрение доступно только владельцу.');return;}
    const old=snapshot.variants.find(x=>x.city===city);
    if(!old||JSON.stringify({...old,enabled:false,autosend:false,test_exempt:false})!==JSON.stringify({...v,enabled:false,autosend:false,test_exempt:false})){status('Сначала сохраните изменённый вариант в черновике или обкатке, затем одобрите отдельно.');return;}
    ask(`Разрешить вариант «${CITIES[city]}» вне белого списка? Общие ограничения шаблона, уверенность и пауза сотрудника сохраняются. Другие города не изменятся.`,'Одобрить этот вариант',apply);
   }else apply();
  });
  content.querySelectorAll('[data-move]').forEach(b=>b.onclick=()=>{
   if(!canManage||busy||uncertain)return;const i=Number(b.closest('[data-index]').dataset.index),j=i+Number(b.dataset.move);if(j<0||j>=v.steps.length)return;
   demote();[v.steps[i],v.steps[j]]=[v.steps[j],v.steps[i]];changed();render();modal.focus();
  });
  content.querySelectorAll('[data-remove]').forEach(b=>b.onclick=()=>{
   if(!canManage||busy||uncertain)return;const i=Number(b.closest('[data-index]').dataset.index);
   ask('Удалить шаг из этого варианта? Изменение вступит в силу после сохранения.','Удалить',()=>{demote();v.steps.splice(i,1);changed();render();modal.focus();});
  });
  content.querySelectorAll('[data-upload]').forEach(input=>input.onchange=async()=>{
   if(!canManage||busy||uncertain)return;const file=input.files?.[0],step=v.steps[Number(input.closest('[data-index]').dataset.index)];if(!file)return;
   if(!/^image\/(jpeg|png|webp)$/.test(file.type)||file.size>25*1024*1024){status('Нужен JPG, PNG или WEBP до 25 МБ.');input.value='';return;}
   setBusy(true);save.disabled=true;content.querySelector('fieldset').disabled=true;status('Загружаю фото…');
   try{
    const result=await upload(path+'/image',file);
    if(!result.ok||!result.data?.asset)throw new Error(result.data?.message||result.data?.error||'Фото не загружено');
    demote();step.asset=result.data.asset;setBusy(false);changed();render();modal.focus();
   }catch(e){setBusy(false);render();status(e.message);modal.focus();}
  });
  content.querySelectorAll('[data-asset]').forEach(async img=>{const url=await thumb?.(img.dataset.asset);if(url&&img.isConnected)img.src=url;});
 }
 function validSnapshot(s){
  return s?.template_id===template.id&&Number.isSafeInteger(s.version)&&s.version>=0&&Array.isArray(s.variants)&&s.variants.length<=4&&new Set(s.variants.map(v=>v?.city)).size===s.variants.length&&s.variants.every(v=>
   v&&Object.hasOwn(CITIES,v.city)&&typeof v.matcher==='string'&&['enabled','autosend','test_exempt'].every(k=>typeof v[k]==='boolean')&&Array.isArray(v.steps)&&v.steps.length>0&&v.steps.length<=40&&v.steps.every(step=>
    step&&['text','question','photo','price','handoff'].includes(step.type)&&['auto','reply','city','stop'].includes(step.after)&&
    (!['text','question'].includes(step.type)||typeof step.text==='string'&&!!step.text.trim())&&
    (step.type!=='photo'||typeof step.asset==='string'&&!!step.asset)&&
    (step.type!=='price'||typeof step.zone_key==='string'&&!!step.zone_key)&&
    (step.type!=='question'||['none','city','zone','weight'].includes(step.expected))));
 }
 // Порядок ключей JSON и городов не является редакцией; порядок шагов является.
 function canonical(value){
  if(Array.isArray(value))return value.map(canonical);
  if(value&&typeof value==='object')return Object.fromEntries(Object.keys(value).sort().map(k=>[k,canonical(value[k])]));
  return value;
 }
 const revision=s=>JSON.stringify(canonical({...s,variants:[...s.variants].sort((a,b)=>a.city.localeCompare(b.city))}));
 async function read(){
  const r=await api('GET',path);
  if(!r.ok||!validSnapshot(r.data))throw new Error(r.data?.message||'Не удалось прочитать сценарий. Настройки не изменены.');
  return r.data;
 }
 save.onclick=async()=>{
  if(!canManage||busy||uncertain||!dirty())return;
  if(variants.some(v=>!v.steps.length||v.steps.some(s=>['text','question'].includes(s.type)&&!s.text?.trim()))){status('Добавьте хотя бы один непустой шаг в каждом варианте.');return;}
  setBusy(true);save.disabled=true;status('Сохраняю…');
  try {
   const expectedVersion=snapshot.version;
   const r=await api('PUT',path,{expected_version:expectedVersion,variants:clone(variants)});
   if(!r.ok){setBusy(false);modal.focus();status(r.status===409?'Конфликт: сценарий изменён другим сотрудником. Ваш черновик сохранён в окне. Закройте без сохранения и откройте заново.':r.data?.message||r.data?.error||'Не удалось сохранить');return;}
   if(!validSnapshot(r.data)||r.data.version!==expectedVersion+1)throw new Error('Неподтверждённая версия PUT');
   // Сервер вправе нормализовать содержимое и снять одобрение; сверяем его ответ, не input.
   const accepted=clone(r.data),fresh=await read();
   if(revision(accepted)!==revision(fresh))throw new Error('Повторное чтение не подтверждает принятую редакцию');
   snapshot=fresh;variants=clone(snapshot.variants);setBusy(false);render();modal.focus();status('Сохранено');await reload?.();
  }catch(e){uncertain=true;setBusy(false);modal.focus();status('Неопределённый результат сохранения: ответ сервера или повторное чтение не подтверждают редакцию. Локальный черновик оставлен в окне. Не повторяйте сохранение: закройте и откройте окно заново.');}
 };
 async function readImportPreview(){
  try{
   const r=await api('GET',path+'/legacy-import'),p=r.data;
   if(!r.ok||p?.template_id!==template.id||p.expected_version!==snapshot.version||typeof p.eligible!=='boolean')return null;
   if(p.eligible&&(typeof p.source_revision!=='string'||!p.source_revision||!validSnapshot({template_id:template.id,version:snapshot.version,variants:[p.candidate]})||p.candidate.city!=='common'||p.candidate.test_exempt!==false||p.candidate.enabled!==template.enabled||p.candidate.autosend!==template.autosend))return null;
   return p;
  }catch{return null;}
 }
 async function importCurrent(){
  if(!canManage||busy||uncertain||dirty()||variants.length||importPreview?.eligible!==true)return;
  const expectedVersion=snapshot.version;
  setBusy(true);status('Сохраняю текущий ответ…');
  try{
   const r=await api('POST',path+'/legacy-import',{expected_version:expectedVersion,source_revision:importPreview.source_revision});
   if(!r.ok){
    if(r.status!==409)throw new Error('Перенос не подтверждён сервером');
    uncertain=true;setBusy(false);modal.focus();status('Конфликт: текущий ответ или сценарий изменён. Ничего не перезаписывайте: закройте и откройте окно заново.');return;
   }
   if(!validSnapshot(r.data)||r.data.version!==expectedVersion+1||r.data.variants.length!==1||r.data.variants[0].city!=='common'||r.data.variants[0].test_exempt!==false||r.data.variants[0].enabled!==importPreview.candidate.enabled||r.data.variants[0].autosend!==importPreview.candidate.autosend)throw new Error('Неподтверждённая версия переноса');
   const accepted=clone(r.data),fresh=await read();
   if(revision(accepted)!==revision(fresh))throw new Error('Повторное чтение не подтверждает перенос');
   snapshot=fresh;variants=clone(fresh.variants);city='common';setBusy(false);render();modal.focus();status('Текущий ответ сохранён. Одобрение «Всем» — отдельный шаг.');await reload?.();
  }catch{
   variants=[clone(importPreview.candidate)];city='common';uncertain=true;setBusy(false);render();modal.focus();
   status('Неопределённый результат сохранения: перенос не подтверждён повторным чтением. Черновик оставлен в окне. Не повторяйте запись: закройте и откройте окно заново.');
  }
 }
 try {const results=await Promise.all([read(),api('GET','/api/salons/ai/price')]);testMode=await getTestMode?.()??null;snapshot=results[0];prices=(results[1].ok?results[1].data?.items||[]:[]).filter(z=>z.enabled);if(!snapshot.variants.length)importPreview=await readImportPreview();if(!overlay.isConnected)return;variants=clone(snapshot.variants);city=variants.find(v=>v.city==='common')?'common':variants[0]?.city||'common';render();}
 catch(e){if(overlay.isConnected){content.textContent=e.message;status('Ошибка чтения');}}
}
