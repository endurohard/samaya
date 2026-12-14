// Проверка нового wire-контракта в собранном UI. Только синтетические HTTP fixtures.
// Серверный COMMIT/rollback отдельно проверяется atomic-payment-postgres.test.ts.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
let source = await readFile(new URL('./booking-accept-payment.browser.mjs', import.meta.url), 'utf8');
const certificateId = '11111111-1111-4111-8111-111111111111';
const couponId = '22222222-2222-4222-8222-222222222222';
function replaceOnce(from, to) {
  assert.equal(source.split(from).length - 1, 1, 'Точка адаптации baseline должна быть уникальна: ' + from.slice(0, 80));
  source = source.replace(from, to);
}
replaceOnce('const scenarios=[', `const scenarios=[
 {name:'atomic-certificate',role:'admin',permissions:{...basePermissions,'bookings.accept_payment':true},allowed:true},
 {name:'atomic-coupon',role:'admin',permissions:{...basePermissions,'bookings.accept_payment':true},allowed:true},`);
replaceOnce("    requests.push(u.pathname);", `    requests.push(u.pathname);
    if(u.pathname==='/api/bookings/booking-a/payment-certificate'){
      assert.equal(req.method(),'POST');
      assert.deepEqual(req.postDataJSON(),{code:'GIFT-TEST'});
      writes.push({path:u.pathname,body:req.postDataJSON(),method:req.method()});
      return route.fulfill({json:{id:'${certificateId}',balance:1000,status:'active'}});
    }
    if(u.pathname==='/api/bookings/promos/coupon-check'){
      assert.equal(req.method(),'GET');
      assert.equal(u.searchParams.get('code'),'ATOM-TEST');
      return route.fulfill({json:{coupon_id:'${couponId}',code:'ATOM',discount_pct:10,discount_amount:null}});
    }`);
replaceOnce("    await page.locator('#saleForm').dispatchEvent('submit');\n    await page.locator('#salePayModal').waitFor({state:'visible'});", `    if(scenario.name==='atomic-certificate'){
      await page.locator('#saleCertCode').fill('GIFT-TEST');
      await page.locator('#saleCertApply').click();
      await page.waitForFunction(()=>document.querySelector('#saleCertMsg').textContent.includes('Баланс:'));
    }else{
      await page.locator('#salePromoCode').fill('ATOM-TEST');
      await page.locator('#salePromoApply').click();
      try { await page.waitForFunction(()=>Number(document.querySelector('#saleDiscount').value)===10); }
      catch(error) { console.error(JSON.stringify({scenario:scenario.name,requests,errors,discount:await page.locator('#saleDiscount').inputValue(),message:await page.locator('#salePromoMsg').innerText()})); throw error; }
    }
    await page.locator('#saleForm').dispatchEvent('submit');
    await page.locator('#salePayModal').waitFor({state:'visible'});`);
replaceOnce("await page.locator('#payTiles [data-method=\"cash\"]').click();", "await page.locator('#payTiles [data-method=\"'+(scenario.name==='atomic-certificate'?'certificate':'cash')+'\"]').click();");
// Legacy payment_method не содержит certificate; фактическое списание задаёт payments[].method.
replaceOnce("body:{payments:[{method:'cash',amount:1000}],payment_method:'cash',discount_pct:0,bonus_spend:0}", `body:scenario.name==='atomic-certificate'
      ?{payments:[{method:'certificate',amount:1000}],payment_method:'cash',discount_pct:0,bonus_spend:0,certificate_id:'${certificateId}'}
      :{payments:[{method:'cash',amount:900}],payment_method:'cash',discount_pct:10,bonus_spend:0,promo_code:'ATOM',coupon_id:'${couponId}'}`);
replaceOnce("w.path==='/api/bookings/booking-a/complete'", "w.path==='/api/bookings/booking-a/complete'||w.path==='/api/bookings/booking-a/payment-certificate'");
replaceOnce('   assert.deepEqual(errors,[]);\n   console.log', `   assert.equal(requests.some(p=>p.endsWith('/redeem')||p.endsWith('/use')),false,'После complete нет отдельного гашения сертификата или купона');
   assert.deepEqual(errors,[]);
   console.log`);
replaceOnce("process.env.SAMAYA_PLAYWRIGHT_PATH || 'playwright'", JSON.stringify(import.meta.resolve(process.env.SAMAYA_PLAYWRIGHT_PATH || 'playwright')));
process.env.SAMAYA_PAYMENT_CASES = 'atomic-certificate,atomic-coupon';
process.env.SAMAYA_PAYMENT_DIST ||= new URL('../dist/',import.meta.url).pathname;
await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
