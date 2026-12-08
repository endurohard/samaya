// Legacy-состояние создаём только в изолированном QA: API уже запрещает новые записи без смены.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
const base = process.env.SAMAYA_QA_URL;
assert.equal(base, 'http://127.0.0.1:56300');
const target = new URL(process.env.SAMAYA_QA_DATABASE_URL || '');
assert.ok(['127.0.0.1', 'localhost'].includes(target.hostname));
assert.equal(target.port, '55436');
assert.equal(target.pathname, '/postgres');
const { Pool } = createRequire(import.meta.url)('../../salon-service/node_modules/pg');
const pool = new Pool({ connectionString: target.href });
const auth = JSON.parse(await readFile(process.env.SAMAYA_QA_AUTH_FILE, 'utf8'));
const { SignJWT } = await import('../../salon-service/node_modules/jose/dist/node/esm/index.js');
auth.token = await new SignJWT({ company_id: auth.user.company_id, role: auth.user.role, type: 'access' })
  .setProtectedHeader({ alg: 'HS256' }).setSubject(auth.user.id).setIssuedAt().setExpirationTime('1h')
  .sign(new TextEncoder().encode(auth.secret));
const { chromium } = await import(process.env.SAMAYA_PLAYWRIGHT_PATH || 'playwright');
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const headers = { Authorization: `Bearer ${auth.token}` };
const date = '2027-02-05';
try {
  for (const width of [393, 1280]) {
    let id;
    const page = await browser.newPage({ viewport: { width, height: 852 }, timezoneId: 'Europe/Moscow', hasTouch: true, isMobile: width < 768 });
    const shiftWrites = [], errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('request', r => { if (r.method() === 'PUT' && r.url().includes('/api/salons/schedule/')) shiftWrites.push(r.url()); });
    try {
      const scheduleUrl = base + '/api/salons/schedule/' + auth.ids.master_kaspiysk + '?from=' + date + '&to=' + date;
      const before = await page.request.get(scheduleUrl, { headers });
      assert.equal(before.status(), 200); assert.deepEqual((await before.json()).items, []);
      // Копируем только независимую QA-запись; существующие записи и график не меняем.
      const seeded = await pool.query(`INSERT INTO bookings.bookings
        (company_id,master_id,client_id,client_phone,client_name,starts_at,ends_at,status,notes,total_price,city)
        SELECT company_id,master_id,client_id,client_phone,client_name,$2::timestamptz,
          $2::timestamptz + (ends_at-starts_at),'confirmed','QA legacy before',total_price,NULL
        FROM bookings.bookings WHERE master_id=$1 AND status='confirmed' ORDER BY starts_at LIMIT 1 RETURNING id`,
        [auth.ids.master_kaspiysk, date + 'T10:00:00+03:00']);
      id = seeded.rows[0]?.id; assert.ok(id);
      await pool.query(`INSERT INTO bookings.booking_services (booking_id,service_id,service_name,price,duration_minutes,sort_order)
        SELECT $1,s.service_id,s.service_name,s.price,s.duration_minutes,s.sort_order
        FROM bookings.booking_services s JOIN bookings.bookings b ON b.id=s.booking_id
        WHERE b.id=(SELECT id FROM bookings.bookings WHERE master_id=$2 AND status='confirmed' AND id<>$1 ORDER BY starts_at LIMIT 1)`,
        [id, auth.ids.master_kaspiysk]);
      await page.addInitScript(({token,user}) => {
        localStorage.setItem('access_token', token); localStorage.setItem('user', JSON.stringify(user)); localStorage.setItem('journalMode', 'list');
      }, { token: auth.token, user: auth.user });
      await page.goto(base + '/#journal');
      await page.waitForFunction(() => document.querySelector('#bMaster option[value]'));
      await page.locator('#journalDate').evaluate((el, date) => { el.value = date; }, date);
      await page.locator('#journalCity').dispatchEvent('change');
      await page.locator(`[data-booking-id="${id}"]`).tap();
      await page.waitForFunction(() => document.querySelector('#addBookingTitle').textContent === 'Изменение записи');
      await page.locator('#bDate').dispatchEvent('change');
      await page.locator('.bk-schedule-setup').waitFor({state:'visible'});
      await page.locator('#bNotes').fill('QA legacy updated');
      await page.locator('[name="shift_start"]').fill('09:01');
      assert.equal(await page.locator('[name="shift_start"]').evaluate(el => el.form), null);
      assert.equal(await page.locator('#bCity').inputValue(), '');
      assert.equal(await page.locator('#addBookingForm').evaluate(form => form.checkValidity()), true);
      const responsePromise = page.waitForResponse(r => r.url().endsWith('/api/bookings/' + id) && r.request().method() === 'PATCH');
      await page.locator('#addBookingSubmit').tap();
      const response = await responsePromise; assert.equal(response.status(), 200);
      const readback = await page.request.get(base + '/api/bookings/' + id, {headers});
      assert.equal(readback.status(), 200);
      const actual = await readback.json(); assert.equal(actual.notes, 'QA legacy updated'); assert.equal(actual.city, null);
      assert.deepEqual(shiftWrites, []); assert.deepEqual(errors, []);
      const after = await page.request.get(scheduleUrl, {headers}); assert.equal(after.status(), 200); assert.deepEqual((await after.json()).items, []);
      console.log(JSON.stringify({width,legacyEdit:true,formValid:true,patchStatus:response.status(),noteReadback:true,shiftPuts:shiftWrites.length,city:null}));
    } finally {
      if (id) {
        await pool.query('DELETE FROM bookings.bookings WHERE id=$1', [id]);
        assert.equal((await pool.query('SELECT count(*)::int AS n FROM bookings.bookings WHERE id=$1', [id])).rows[0].n, 0);
        console.log(JSON.stringify({width,cleanupVerified:true}));
      }
      await page.close();
    }
  }
} finally { await browser.close(); await pool.end(); }
