import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {canAcceptBookingPayment, BOOKING_PAYMENT_PERMISSION_MESSAGE} from '../src/modules/booking-payment.js';

// Полная таблица ролей и строго булевых битов, включая старые JWT.
for(const role of ['owner','admin','master','client','unknown',undefined]){
 test(`capability ${role}: edit + accept либо полный finance; без автодефолтов`,()=>{
  for(const edit of [undefined,false,true,'true'])for(const accept of [undefined,false,true,'true'])for(const view of [undefined,false,true])for(const manage of [undefined,false,true]){
   const claims={role,permissions:{'bookings.edit':edit,'bookings.accept_payment':accept,'finance.view':view,'finance.manage':manage}};
   const expected=role==='owner'||(['admin','master'].includes(role)&&edit===true&&(accept===true||(view===true&&manage===true)));
   assert.equal(canAcceptBookingPayment(claims),expected,JSON.stringify(claims));
  }
  assert.equal(canAcceptBookingPayment({role}),role==='owner');
 });
}
test('неизвестный JWT не разрешает приём оплаты',()=>{
 for(const claims of [null,undefined,{}, {permissions:{'bookings.accept_payment':true}}])assert.equal(canAcceptBookingPayment(claims),false);
});

const app=readFileSync(new URL('../src/app.js',import.meta.url),'utf8');
const requireStart=app.indexOf('  function requireBookingPaymentPermission(');
const requireCode=app.slice(requireStart,app.indexOf('\n  function updateSaleTotal(',requireStart));
const openStart=app.indexOf('  function openSaleFor(');
const openCode=app.slice(openStart,app.indexOf('\n  // Sales period pills',openStart));
const modalStart=app.indexOf('  async function openSaleModal(');
const modalCode=app.slice(modalStart,app.indexOf('\n  function closeSaleModal(',modalStart));

test('прямой openSaleFor не обходит permission guard',()=>{
 let opened=0;const messages=[];
 const context={canAcceptBookingPayment,BOOKING_PAYMENT_PERMISSION_MESSAGE,store:{access:'fixture'},decodeJwt:()=>({role:'admin',permissions:{'bookings.edit':true}}),toast:message=>messages.push(message),openSaleModal:()=>opened++};
 vm.runInNewContext(requireCode+openCode+`\nopenSaleFor({id:'b',status:'pending'});`,context);
 assert.equal(opened,0);assert.deepEqual(messages,[BOOKING_PAYMENT_PERMISSION_MESSAGE]);
});
test('прямой openSaleModal без права не меняет ни DOM, ни состояние продажи',async()=>{
 const messages=[];
 const context={canAcceptBookingPayment,BOOKING_PAYMENT_PERMISSION_MESSAGE,store:{access:'fixture'},decodeJwt:()=>({role:'client'}),toast:message=>messages.push(message)};
 await vm.runInNewContext(requireCode+modalCode+`\nopenSaleModal('b',1000,'',null,null);`,context);
 assert.deepEqual(messages,[BOOKING_PAYMENT_PERMISSION_MESSAGE]);
 assert.equal('salesCurrentBookingId' in context,false);
});
test('прямой openSaleFor не открывает проведение завершённой/отменённой записи даже владельцу',()=>{
 let opened=0;
 const context={canAcceptBookingPayment,BOOKING_PAYMENT_PERMISSION_MESSAGE,store:{access:'fixture'},decodeJwt:()=>({role:'owner'}),toast:()=>{},openSaleModal:()=>opened++};
 for(const status of ['completed','canceled','no_show',undefined])vm.runInNewContext(requireCode+openCode+`\nopenSaleFor({id:'b',status:${JSON.stringify(status)}});`,context);
 assert.equal(opened,0);
});
