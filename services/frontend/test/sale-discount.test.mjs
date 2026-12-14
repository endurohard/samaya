import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const app=readFileSync(new URL('../src/app.js',import.meta.url),'utf8');
const start=app.indexOf('  async function openSaleModal(');
const code=app.slice(start,app.indexOf('\n  function closeSaleModal(',start));
test('окно оплаты переносит сохранённую скидку без потери копеек',async()=>{
 for(const [price,amount] of [[9000,1000],[300,100],[1000,0],[1000,1000],[1000,0.01]]) {
  const nodes=new Map();
  const context={requireBookingPaymentPermission:()=>true,paymentIdentity:()=> 'fixture-identity',_saleModalRequest:0,document:{getElementById:id=>{if(!nodes.has(id))nodes.set(id,{});return nodes.get(id);}},els:{},loadBonusSettings:()=>({accrual_rate:0,max_spend_pct:0}),updateSaleTotal(){}};
  await vm.runInNewContext(code+`\nopenSaleModal('b',${price},'',null,null,${amount})`,context);
  const percent=Number(nodes.get('saleDiscount').value);
  assert.equal(Math.round(price*percent)/100,amount);
  assert.equal(nodes.get('saleDiscount').step,'any');
 }
});
test('переход из карточки передаёт скидку записи в окно оплаты',()=>{
 const start=app.indexOf('  function openSaleFor(');
 const code=app.slice(start,app.indexOf('\n  // Sales period pills',start));
 let args;
 vm.runInNewContext(code+`\nopenSaleFor({id:'b',status:'pending',total_price:9000,discount_amount:1000,services:[]})`,{requireBookingPaymentPermission:()=>true,escapeHtml:String,formatPrice:String,openSaleModal:(...a)=>{args=a;}});
 assert.equal(args[5],1000);
});
