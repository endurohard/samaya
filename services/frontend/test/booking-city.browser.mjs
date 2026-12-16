// Собранный журнал в Chrome. Все запросы перехватываются локально.
import assert from 'node:assert/strict';
const { chromium } = await import(process.env.SAMAYA_PLAYWRIGHT_PATH || 'playwright');
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const masters = [['Москва'], ['Каспийск', 'Москва']].map((work_cities, index) => ({
  id: `m${index}`, display_name: `Врач ${index}`, position: 'Врач', is_active: true, provides_services: true, work_cities,
}));
const errors = [];
let release, externalShift = false;
try {
  const page = await browser.newPage({ timezoneId: 'Europe/Moscow' });
  page.setDefaultTimeout(3000);
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/*', async route => {
    const req = route.request(), u = new URL(req.url());
    if (u.hostname !== 'samaya.test') return route.abort();
    if (!u.pathname.startsWith('/api/')) {
      const file = u.pathname === '/' ? 'index.html' : u.pathname.slice(1);
      try { return await route.fulfill({ path: new URL('../dist/' + file, import.meta.url).pathname }); }
      catch { return route.fulfill({ status: 404, body: '' }); }
    }
    if (!['GET', 'OPTIONS'].includes(req.method())) errors.push(req.method() + u.pathname);
    if (u.pathname === '/api/bookings') return route.fulfill({ json: { items: [{
      id: 'legacy', master_id: 'm0', status: 'confirmed', city: null, services: [],
      starts_at: '2030-01-10T09:00:00Z', ends_at: '2030-01-10T09:30:00Z', client_name: 'Тест', total_price: 0,
    }] } });
    if (u.pathname === '/api/salons/masters') return route.fulfill({ json: { items: masters } });
    if (u.pathname === '/api/salons/services') return route.fulfill({ json: { items: [
      { id: 's1', name: 'Процедура', duration_minutes: 30, price: 1000, is_active: true },
    ] } });
    if (u.pathname.endsWith('/slots') || u.pathname.endsWith('/staff-slots')) {
      return route.fulfill({ json: { items: [], meta: { schedule: 'day_off_or_missing' } } });
    }
    if (u.pathname.startsWith('/api/salons/schedule/m')) {
      const date = u.searchParams.get('from');
      if (u.searchParams.get('to') !== date || u.searchParams.has('city')) errors.push(u.search);
      const shift = { work_date: date, is_day_off: false, start_time: '10:00', end_time: '18:00', city: 'Каспийск' };
      if (date === '2030-01-15' && !externalShift) return route.fulfill({ json: { items: [] } });
      if (date === '2030-01-12' || date === '2030-01-14') shift.city = null;
      if (date === '2030-01-13') await new Promise(resolve => { release = resolve; });
      return route.fulfill({ json: { items: date === '2030-01-11' ? [] : [shift] } });
    }
    return route.fulfill({ json: { items: [] } });
  });
  await page.addInitScript(() => {
    localStorage.setItem('access_token', 'e30.' + btoa(JSON.stringify({ role: 'owner', company_id: 'c1', exp: 4102444800 })) + '.test');
    localStorage.setItem('user', JSON.stringify({ id: 'u1', role: 'owner', full_name: 'Тест' }));
    localStorage.setItem('journalMode', 'list');
  });
  await page.goto('http://samaya.test/#journal');
  await page.locator('#bMaster option[value=m0]').waitFor({ state: 'attached' });
  const city = page.locator('#bCity'), date = page.locator('#bDate');
  const expectCity = value => page.waitForFunction(v => document.querySelector('#bCity').value === v, value);
  await page.locator('#journalDate').evaluate(el => { el.value = '2030-01-10'; el.dispatchEvent(new Event('change')); });
  await page.locator('#addBookingToggle:visible, #journalFab:visible').first().click();
  assert.equal(await date.inputValue(), '2030-01-10', 'Открываем на выбранную дату журнала');
  await expectCity('Каспийск');
  await date.fill('2030-01-11');
  await expectCity('Москва');
  const master = page.locator('#bMaster');
  await master.selectOption('m1');
  assert.equal(await city.inputValue(), '', 'Не угадываем город при двух городах профиля');
  await master.selectOption('m0');
  await expectCity('Москва');
  await date.fill('2030-01-12');
  await page.locator('#addBookingBlock a[href="#schedule"]').waitFor();
  assert.match(await page.locator('#addBookingBlock').innerText(), /в смене не указан город/i);
  assert.equal(await city.inputValue(), '', 'Профиль не исправляет смену без города');
  assert.equal(await page.locator('.bk-schedule-setup').count(), 0);
  const pending = page.waitForRequest(r => r.url().includes('from=2030-01-13'));
  await date.fill('2030-01-13');
  await pending;
  await city.selectOption('Москва');
  const late = page.waitForResponse(r => r.url().includes('from=2030-01-13'));
  release();
  await (await late).finished();
  await date.fill('2030-01-14');
  await page.locator('#addBookingBlock a[href="#schedule"]').waitFor();
  assert.equal(await city.inputValue(), 'Москва', 'Явный выбор сохранён, но проблема смены видна');
  await page.locator('#addBookingCancel').click();
  await page.locator('.booking-row[data-booking-id="legacy"]').click();
  await page.locator('#bFootRepeat').waitFor();
  await date.fill('2030-01-11');
  await master.selectOption('m1');
  await master.selectOption('m0');
  assert.equal(await city.inputValue(), '', 'Исторический null оставляем как есть');
  await page.locator('#addBookingCancel').click();
  await page.locator('#addBookingToggle:visible, #journalFab:visible').first().click();
  await date.fill('2030-01-15');
  await expectCity('Москва');
  await page.locator('.bk-combo-trigger').click();
  await page.locator('.bk-combo-opt[data-service-id="s1"]').click();
  await page.locator('.bk-schedule-setup').waitFor();
  assert.equal(await page.locator('[name=shift_city]').inputValue(), '', 'Создание смены требует явного выбора');
  externalShift = true;
  await page.locator('#bScheduleRecheck').click();
  await expectCity('Каспийск');
  // Карточку можно открыть раньше, чем загрузится список мастеров.
  let resume;
  const gate = new Promise(resolve => { resume = resolve; });
  await page.route('**/api/salons/masters*', async route => { await gate; await route.fallback(); });
  await page.reload();
  await page.locator('#addBookingToggle:visible, #journalFab:visible').first().click();
  assert.equal(await master.inputValue(), '');
  await date.fill('2030-01-11');
  resume();
  await expectCity('Москва');
  assert.deepEqual(errors, []);
  console.log('Город новой записи: OK');
} finally { await browser.close(); }
