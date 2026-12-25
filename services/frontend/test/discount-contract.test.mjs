import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const app=readFileSync(new URL('../src/app.js',import.meta.url),'utf8');
const start=app.indexOf('  function bookingStartTimestamp(');
const code='const journalClock = null;\n'+app.slice(start,app.indexOf('\n  // Отправка формы',start));
test('создание и автосохранение передают абсолютную скидку без обнуляющего процента',()=>{
 for(const editingBookingId of [null,'b']) {
  const context={FormData:class{get(k){return {master_id:'m',client_phone:'79990000000'}[k];}},els:{addBookingForm:{}},bookingStartLocal:()=> '2026-12-10T10:00',getBookingClientName:()=>'',svcRows:[{service_id:'s',price:1000,duration:60}],cachedServices:[{id:'s',price:1000,duration_minutes:60}],bookingDiscountSum:()=>100,selectedBookingColor:null,editingBookingId,document:{getElementById:()=>({value:'Москва'})}};
  const body=vm.runInNewContext(code+'\nbuildBookingBody()',context).body;
  assert.equal(body.discount_amount,100);
  const serverDiscount=body.discount_pct!==undefined ? 1000*body.discount_pct/100 : body.discount_amount;
  assert.equal(serverDiscount,100);
  assert.equal(Object.hasOwn(body,'discount_pct'),false);
 }
});
