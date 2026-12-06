import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('../src/widget.js',import.meta.url),'utf8');
function widget() {
 const nodes=new Map();
 const node=id=>{if(!nodes.has(id))nodes.set(id,{value:'',textContent:'',hidden:false,innerHTML:'',handlers:{},addEventListener(k,f){this.handlers[k]=f;},querySelectorAll(){return [];},querySelector(){return node('submit');}});return nodes.get(id);};
 let resolveSlots;
 const writes=[];
 const ctx={document:{getElementById:node},location:{search:''},URLSearchParams,Intl,Date,Set,FormData:class{get(k){return {client_name:'Тест',client_phone:'+79990000000',pd_consent:'on'}[k];}},setTimeout(){},fetch:async(path,options)=>{if(options){writes.push(JSON.parse(options.body));return {ok:false,status:400,json:async()=>({message:'Проверка'})};}return await new Promise(r=>{resolveSlots=r;});}};
 vm.runInNewContext(source.replace('  initDate();\n  void loadServices();\n  void loadMasters();','  globalThis.qa = {state, loadSlots, initDate};'),ctx);
 return {ctx,nodes,node,writes,respond(data){resolveSlots({ok:true,json:async()=>data});}};
}
test('публичная запись получает город смены из meta и передаёт его в POST',async()=>{
 const w=widget(),{state,loadSlots}=w.ctx.qa;
 state.selectedMaster='m';state.selectedDate='2026-12-10';state.selectedServices.add('s');
 const pending=loadSlots();w.respond({items:[{starts_at:'2026-12-10T07:00:00Z'}],meta:{city:'Каспийск',total_duration_minutes:60}});await pending;
 assert.equal(state.city,'Каспийск');
 assert.ok(w.node('slotsHint').textContent.includes('Каспийск'));
 state.selectedSlot=state.slots[0];
 await w.node('bookForm').handlers.submit({preventDefault(){}});
 assert.equal(w.writes[0].city,'Каспийск');
});
test('новый запрос слотов сразу сбрасывает старый город и выбранное время, даже при пустой дате',async()=>{
 const w=widget(),{state,loadSlots}=w.ctx.qa;
 state.selectedSlot={starts_at:'old'};state.city='Москва';state.slots=[state.selectedSlot];
 const request=state.slotsReq;
 await loadSlots();
 assert.equal(state.city,null);assert.equal(state.selectedSlot,null);assert.equal(state.slots.length,0);
 assert.ok(state.slotsReq>request);
});
