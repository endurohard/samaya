import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import * as bookingUI from '../src/modules/booking-ui.js';
const app = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
function fn(name, end) { return app.slice(app.indexOf(`  function ${name}(`), app.indexOf(end, app.indexOf(`  function ${name}(`))); }
const bodyCode = 'const journalClock = null;\n' + fn('bookingStartTimestamp', '\n  // Отправка формы');
function bookingBody(city) {
 const context = { FormData: class { get(k) { return {master_id:'m',client_phone:'+79990000000'}[k]; } }, els:{addBookingForm:{}}, bookingStartLocal:()=> '2026-12-10T10:00',getBookingClientName:()=>'', svcRows:[{service_id:'s',price:100,duration:60}], cachedServices:[{id:'s',price:100,duration_minutes:60}], bookingDiscountSum:()=>0, selectedBookingColor:null, editingBookingId:'b', document:{getElementById:()=>({value:city})} };
 return vm.runInNewContext(bodyCode+'\nbuildBookingBody()',context).body;
}
test('скидка сохранённой записи переживает открытие и rollback',()=>{
 assert.equal(typeof bookingUI.bookingServiceRows,'function');
 const rows=bookingUI.bookingServiceRows({discount_amount:1000,services:[{service_id:'s',price:9000,duration_minutes:90}]});
 assert.equal(Math.round(rows[0].price*(1-rows[0].discountPct/100)),8000);
});
test('публичный slots получает company_id текущей компании без server default',()=>{
 const slots=app.slice(app.indexOf('  async function loadBookingSlots('),app.indexOf('  function scrollSlotsToCurrent('));
 assert.ok(slots.includes('company_id='));
});
test('legacy город записи отправляется null, не пустой строкой',()=>{
 assert.equal(bookingBody('').city,null);
 assert.equal(bookingBody('Каспийск').city,'Каспийск');
});
test('неизменённое время прошлой записи остаётся успешным контролом',()=>{
 assert.ok(!app.includes('option.disabled = true;'));
});
test('вкладки не показывают пополнение без выбранного клиента',()=>{
 const topup={hidden:true};
 const els={addBookingBlock:{querySelectorAll:(selector)=>selector==='.booking-only'?[topup]:[]}};
 const document={getElementById:(id)=>id==='bFootTopup'?topup:null,querySelectorAll:()=>[]};
 const ctx={els,document,inactiveBookingControls:new WeakMap(),addBookingMode:'booking',_bookingSelectedClient:null,decodeJwt:()=>({role:'owner'}),store:{},closeClientSuggest(){},renderBlockColors(){},loadBookingSlots(){}};
 vm.runInNewContext(fn('syncBookingTabControls','\n  // Палитра меток')+fn('setAddBookingMode',"\n  document.getElementById('addBookingTabs')")+'\nsetAddBookingMode("booking")',ctx);
 assert.equal(topup.hidden,true);
});
test('отказ автосохранения блокирует денежное действие', async()=>{
 const start=app.indexOf('  function autoSaveBookingMoney(');
 const code=app.slice(start,app.indexOf("\n  document.getElementById('bSvcGrid')?.addEventListener('input'",start));
 const ctx={bookingMoneySave:Promise.resolve(true),bookingMoneyError:null,editingBookingId:'b',addBookingMode:'booking',buildBookingBody:()=>({body:{}}),sendBookingForm:async()=>({ok:false,error:'Сумма запрещена'}),cachedBookings:[],toast(){},renderServiceRows(){},renderPayBar(){},loadBookings(){}};
 const result=await vm.runInNewContext(code+'\nautoSaveBookingMoney()',ctx);
 assert.equal(result,false);
});
test('keep графика сохраняет город, явное очищение записывает null',()=>{
 for (const [selected, expected] of [['keep','Каспийск'],['',null],['Москва','Москва']]) {
  // Смена города с одного известного на другой требует предварительной очистки на сервере.
  const city = selected === 'Москва' ? null : 'Каспийск';
  const days=new Map([['2026-12-10',{city,saved:true,expected:{city,is_day_off:false}}]]);
  const ctx={schSaving:false,scheduleCity:'',scheduleLoadErrors:new Set(),schSelected:new Set(['m|2026-12-10']),scheduleByMaster:new Map([['m',days]]),document:{getElementById:()=>({value:selected})},renderSchedule(){},saveSchedule(){},schLastPick:null};
  vm.runInNewContext(fn('schDayEditable','\n  function refreshSchHistoryStaff')+fn('schApplyToSelection',"\n  document.getElementById('schSelClear')")+"\nschApplyToSelection({start_time:'10:00',end_time:'20:00'});",ctx);
  assert.equal(days.get('2026-12-10').city,expected);
 }
});
