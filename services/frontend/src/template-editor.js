import { escapeHtml as esc } from './modules/utils.js';
// Общие поля сохраняются старым API отдельно от CAS-сценария; флаги не подмешиваются.
export function openTemplateEditor({template=null,api,canManage,reload,focusBody=false}) {
 if(!canManage)return;
 const opener=document.activeElement,overlay=document.createElement('div');
 overlay.className='scenario-backdrop';
 overlay.innerHTML=`<section data-scenario-modal data-template-modal role="dialog" aria-modal="true" aria-labelledby="templateEditorTitle" tabindex="-1"><header><h2 id="templateEditorTitle">${template?'Общие поля шаблона':'Новый шаблон'}</h2><button class="btn-ghost" type="button" data-close aria-label="Закрыть">×</button></header><main><form class="scenario-editor" novalidate><label>Название<input name="title" maxlength="200" value="${esc(template?.title||'')}"></label><label>Условия общего ответа<textarea name="matcher" rows="3" maxlength="2000">${esc(template?.matcher||'')}</textarea></label><label>Текст общего ответа<textarea name="body" rows="6" maxlength="2000">${esc(template?.body||'')}</textarea></label><p class="hint">Это общий старый ответ, не текст Москвы или другого городского варианта. Новая тема создаётся выключенной, без автоотправки. Настройте и одобрите города отдельно.</p><label>Быстрый код (только цифры)<input name="shortcut" value="${esc(template?.shortcut||'')}" inputmode="numeric"></label><label>Порядок<input name="sort_order" type="number" value="${esc(String(template?.sort_order??100))}"></label></form></main><div data-confirm hidden><p>Отбросить несохранённые общие поля?</p><button class="btn-danger-outline" type="button" data-discard>Отбросить изменения</button><button class="btn-ghost" type="button" data-continue>Продолжить редактирование</button></div><footer><span role="status" data-message></span><button class="btn-ghost" type="button" data-close>Закрыть</button><button class="btn-primary" type="button" data-submit>${template?'Сохранить общие поля':'Создать черновик'}</button></footer></section>`;
 const modal=overlay.firstElementChild,form=overlay.querySelector('form'),confirm=overlay.querySelector('[data-confirm]'),message=overlay.querySelector('[data-message]'),submit=overlay.querySelector('[data-submit]');
 const value=()=>Object.fromEntries(new FormData(form));
 let baseline=JSON.stringify(value()),busy=false,accepted=false;
 const previous=document.body.style.overflow;
 document.body.append(overlay);document.body.style.overflow='hidden';
 const close=()=>{overlay.remove();document.body.style.overflow=previous;(opener?.isConnected?opener:document.getElementById('aiTplAddBtn'))?.focus();};
 const requestClose=()=>{if(busy)return;if(!accepted&&JSON.stringify(value())!==baseline){confirm.hidden=false;confirm.querySelector('[data-continue]').focus();}else close();};
 overlay.querySelectorAll('[data-close]').forEach(b=>b.onclick=requestClose);
 confirm.querySelector('[data-discard]').onclick=close;
 confirm.querySelector('[data-continue]').onclick=()=>{confirm.hidden=true;modal.focus();};
 overlay.onclick=e=>{if(e.target===overlay)requestClose();};
 overlay.onkeydown=e=>{
  if(e.key==='Escape'){e.preventDefault();e.stopPropagation();if(!confirm.hidden){confirm.hidden=true;modal.focus();}else requestClose();}
  if(e.key==='Tab'){
   const els=[...modal.querySelectorAll('button:not(:disabled),input:not(:disabled),textarea:not(:disabled)')].filter(e=>e.getClientRects().length),first=els[0],last=els.at(-1);
   if(e.shiftKey&&(document.activeElement===first||document.activeElement===modal)){e.preventDefault();last?.focus();}
   else if(!e.shiftKey&&(document.activeElement===last||document.activeElement===modal)){e.preventDefault();first?.focus();}
  }
 };
 form.onsubmit=e=>{e.preventDefault();};
 submit.onclick=async()=>{
  if(busy||accepted)return;
  const fields=value(),payload={title:fields.title.trim(),matcher:fields.matcher.trim(),body:fields.body.trim(),shortcut:fields.shortcut.trim(),sort_order:Number(fields.sort_order)};
  if(!payload.title||payload.matcher.length<3||!payload.body){message.textContent='Укажите название, условия и непустой текст ответа.';return;}
  if(payload.shortcut&&!/^\d+$/.test(payload.shortcut)){message.textContent='Быстрый код — только цифры.';return;}
  if(!Number.isFinite(payload.sort_order)){message.textContent='Укажите числовой порядок.';return;}
  if(!template){payload.enabled=false;payload.autosend=false;}
  busy=true;submit.disabled=true;form.inert=true;message.textContent='Сохраняю…';
  try{
   const r=await api(template?'PUT':'POST','/api/salons/ai/templates'+(template?'/'+encodeURIComponent(template.id):''),payload);
   if(!r.ok)throw new Error(r.data?.message||r.data?.error||'Не удалось сохранить');
   accepted=true;
   const fresh=await api('GET','/api/salons/ai/templates'),saved=fresh.ok&&fresh.data?.items?.find(t=>t.id===(template?.id||r.data?.id));
   if(!saved||Object.entries(payload).some(([k,v])=>k==='shortcut'?(saved[k]||'')!==v:saved[k]!==v))throw new Error('Запись принята, но повторное чтение не подтвердилось. Закройте окно и обновите список; не создавайте дубликат.');
   await reload?.();busy=false;baseline=JSON.stringify(value());close();
  }catch(e){busy=false;submit.disabled=accepted;form.inert=accepted;modal.focus();message.textContent=e.message;}
 };
 form.querySelector(focusBody?'[name="body"]':'input').focus();
}
