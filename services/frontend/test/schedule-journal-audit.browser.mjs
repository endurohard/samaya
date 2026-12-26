import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

const { chromium } = await import(process.env.SAMAYA_PLAYWRIGHT_PATH || 'playwright');
async function scenario(view, check, { failed = false, timezone = 'Europe/Moscow', browserTimezone = 'Europe/Moscow', midnight = false, omitTimezone = false, omitConflicts = false, dst = false, moscowDay = false } = {}) {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage({ timezoneId: browserTimezone });
  page.setDefaultTimeout(2500);
  const errors = [], writes = [];
  page.on('pageerror', e => errors.push(e.message));
  const masters = ['Смена', 'Выходной', 'Без смены', 'Без часов'].map((display_name, i) => ({
    id: `m${i}`, display_name, is_active: true, provides_services: true, work_cities: i === 2 ? ['Каспийск'] : i === 3 ? null : ['Москва', 'Каспийск'],
  }));
  const date = dst ? '2026-10-25' : '2026-03-15';
  const shift = { work_date: date, city: 'Каспийск', start_time: dst ? '02:30:00' : midnight ? '21:00:00' : '10:00:00', end_time: dst ? '04:00:00' : midnight ? '23:59:00' : '18:00:00', is_day_off: false };
  const book = { master_id: 'm0', status: 'confirmed', starts_at: `${date}T08:00:00+03:00`, ends_at: `${date}T09:00:00+03:00`, total_price: 0, services: [] };
  const items = moscowDay ? [
    { ...book, id: 'early', starts_at: '2026-03-14T21:15:00Z', ends_at: '2026-03-14T21:45:00Z', city: 'Москва', workDate: date, schedule_conflicts: ['outside_shift'], client_name: 'Ночная запись' },
    { ...book, id: 'midday', starts_at: '2026-03-15T09:15:00Z', ends_at: '2026-03-15T09:45:00Z', city: 'Москва', workDate: date, schedule_conflicts: [], client_name: 'Дневная запись' },
  ] : dst ? [
    // Одни и те же настенные часы в Berlin, но PostgreSQL начинает смену во втором вхождении 02:30.
    { ...book, id: 'first-fold', city: 'Каспийск', starts_at: `${date}T02:45:00+02:00`, ends_at: `${date}T02:55:00+02:00`, schedule_conflicts: ['outside_shift'], client_name: 'Первое вхождение' },
    { ...book, id: 'second-fold', city: 'Каспийск', starts_at: `${date}T02:45:00+01:00`, ends_at: `${date}T02:55:00+01:00`, schedule_conflicts: [], client_name: 'Второе вхождение' },
    { ...book, id: 'inside-fold', master_id: 'm1', city: 'Каспийск', starts_at: `${date}T02:45:00+02:00`, ends_at: `${date}T02:55:00+02:00`, schedule_conflicts: [], client_name: 'До второго конца смены' },
  ] : midnight ? [
    { ...book, id: 'crossing', city: 'Каспийск', starts_at: `${date}T18:45:00Z`, ends_at: `${date}T19:05:00Z`, schedule_conflicts: ['outside_shift'], client_name: 'За полночь' },
    { ...book, id: 'within', city: 'Каспийск', starts_at: `${date}T18:45:00Z`, ends_at: `${date}T18:55:00Z`, schedule_conflicts: [], client_name: 'До полуночи' },
  ] : [{ ...book, id: 'mismatch', city: 'Москва', schedule_conflicts: ['outside_shift', 'city_mismatch'], client_name: 'Проверочная запись' }, { ...book, id: 'legacy', master_id: 'inactive', city: null, schedule_conflicts: ['missing_shift'], client_name: 'Историческая запись' }];
  await page.clock.setFixedTime(new Date(`${date}T${moscowDay ? '00:50' : '12:00'}:00+03:00`));
  try {
    await page.route('**/*', async route => {
      const req = route.request(), u = new URL(req.url());
      if (u.hostname !== 'samaya.test') return route.abort();
      if (u.pathname.startsWith('/api/')) {
        let data = { items: [] };
        if (u.pathname === '/api/salons/masters') data = { items: masters };
        if (u.pathname === '/api/salons/services') data = { items: [{ id: 's1', name: 'Услуга', duration_minutes: 30, price: 100 }] };
        if (u.pathname.startsWith('/api/bookings') && req.method() !== 'GET') {
          writes.push({ method: req.method(), path: u.pathname });
          return route.fulfill({ status: 405, json: {} });
        }
        if (u.pathname === '/api/bookings') data = {
          items: items.filter(b => (!u.searchParams.get('city') || u.searchParams.get('city') === b.city)
            && (!b.workDate || u.searchParams.get('from') <= b.workDate && b.workDate <= u.searchParams.get('to')))
            .map(({ schedule_conflicts, ...row }) => omitConflicts ? row : { ...row, schedule_conflicts }),
          ...(omitTimezone ? {} : { meta: { timezone } }),
        };
        if (u.pathname === '/api/salons/schedule/m0/history') {
          assert.equal(u.searchParams.get('from'), '2026-03-01');
          assert.equal(u.searchParams.get('to'), '2026-03-31');
          data = { items: [{ id: 'event-1', master_id: 'm0', date, actor_id: 'editor-1', changed_at: `${date}T10:00:00Z`, before: null, after: shift }] };
        }
        if (/\/schedule\/m\d$/.test(u.pathname)) {
          if (req.method() === 'PUT') {
            writes.push(req.postDataJSON());
            return route.fulfill({ status: 409, json: { code: 'SCHEDULE_BOOKING_CONFLICT', message: `${date}: активных записей — 1` } });
          }
          if (failed && u.pathname.endsWith('/m0')) return route.fulfill({ status: 503, json: {} });
          const i = Number(u.pathname.at(-1));
          const row = [shift, dst ? { ...shift, start_time: '00:30:00', end_time: '02:30:00' } : { ...shift, city: null, is_day_off: true, start_time: null, end_time: null }, null, { ...shift, end_time: null }][i];
          if (row && (!u.searchParams.get('city') || u.searchParams.get('city') === row.city)) data = { items: [row] };
        }
        return route.fulfill({ json: data });
      }
      const file = u.pathname === '/' ? 'index.html' : u.pathname.slice(1);
      try { await route.fulfill({ body: await readFile(new URL(`../dist/${file}`, import.meta.url)), contentType: file.endsWith('.js') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : 'text/html' }); }
      catch { await route.fulfill({ status: 404, body: '' }); }
    });
    await page.addInitScript(() => {
      localStorage.setItem('access_token', 'e30.' + btoa(JSON.stringify({ role: 'owner', exp: 4102444800 })) + '.test');
      localStorage.setItem('user', JSON.stringify({ id: 'u1', role: 'owner', full_name: 'Тест' }));
    });
    await page.goto(`http://samaya.test/#${view}`);
    await check({ page, date, writes });
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
}

test('Журнал: фактические часы, выходной, отсутствие смены и часов', () => scenario('journal', async ({page}) => {
  const heads = page.locator('.cal-master-head');
  await heads.filter({ hasText: /10:00.*18:00.*Каспийск/ }).waitFor();
  await heads.filter({ hasText: 'Выходной' }).getByText('Выходной', { exact: true }).last().waitFor();
  await heads.getByText('Нет смены', { exact: true }).waitFor();
  await heads.getByText('Часы не заданы', { exact: false }).waitFor();
  const card = page.locator('.cal-booking[data-id="mismatch"]');
  await card.getByText('Другой город смены', { exact: false }).waitFor();
  await card.getByText('Вне часов смены', { exact: false }).waitFor();
}));

test('Журнал: московские 00:15 и 12:15 в календаре и списке при предыдущем дне в браузере', () => scenario('journal', async ({page, date, writes}) => {
  const early = page.locator('.cal-booking[data-id="early"]');
  const midday = page.locator('.cal-booking[data-id="midday"]');
  await early.getByText('00:15–00:45', { exact: true }).waitFor();
  await midday.getByText('12:15–12:45', { exact: true }).waitFor();
  assert.equal(await page.locator('#journalDate').inputValue(), date);
  for (const [card, hour] of [[early, '00'], [midday, '12']]) {
    const axis = page.locator('.cal-time-axis:not(.right)');
    const top = await card.evaluate(el => parseFloat(el.style.top));
    const baseline = await axis.getByText(`${hour}:00`, { exact: true }).evaluate(el => parseFloat(el.style.top));
    const next = hour === '00' ? '01' : '13';
    const step = await axis.getByText(`${next}:00`, { exact: true }).evaluate(el => parseFloat(el.style.top)) - baseline;
    assert.ok(Math.abs(top - baseline - step / 4) < 0.1);
  }
  const audit = page.locator('#journalShiftConflicts');
  await audit.locator('summary').click();
  await audit.getByRole('button', { name: /2026-03-15 · 00:15–00:45 · Ночная запись/ }).click();
  await page.locator('#bkModalTitle').getByText(/15 марта 2026 · 00:15–00:45/).waitFor();
  await page.locator('#bkModalClose').click();
  await early.click();
  await page.locator('#bTime option[value="00:15"]').waitFor({ state: 'attached' });
  assert.equal(await page.locator('#bDate').inputValue(), date);
  await page.locator('#addBookingClose').click();
  await page.setViewportSize({ width: 393, height: 852 });
  await page.getByRole('tab', { name: 'Список' }).click();
  await page.locator('.booking-row[data-booking-id="early"]').getByText('00:15–00:45').waitFor();
  await page.locator('.booking-row[data-booking-id="midday"]').getByText('12:15–12:45').waitFor();
  await page.getByRole('tab', { name: 'Месяц' }).click();
  const clinicDate = page.locator(`[data-month-date="${date}"]`);
  await clinicDate.getByText('2 зап.').waitFor();
  assert.equal(await clinicDate.evaluate(el => el.classList.contains('today')), true);
  await clinicDate.click();
  await early.getByText('00:15–00:45', { exact: true }).waitFor();
  assert.deepEqual(writes, []);
}, { moscowDay: true, browserTimezone: 'America/New_York' }));

test('Журнал: без города не считается записью Москвы; прошлую запись можно открыть во всех городах', () => scenario('journal', async ({page, writes}) => {
  await page.selectOption('#journalCity', 'Москва');
  const notice = page.locator('#journalAuditNotice');
  await notice.getByText(/Без города: 1/).waitFor();
  assert.equal(await page.locator('[data-id="legacy"]').count(), 0);
  await notice.getByRole('button', { name: 'Показать все города' }).click();
  await page.locator('#journalPastConfirmed summary').click();
  await page.locator('#journalPastConfirmed').getByRole('button', { name: /Историческая запись.*Город не указан/ }).click();
  await page.locator('#bkModal').getByText(/Историческая запись/).waitFor();
  assert.deepEqual(writes, []);
}));

test('Журнал: без результата API сбой чтения смены не превращается в конфликт', () => scenario('journal', async ({page}) => {
  await page.locator('.cal-master-head').getByText('Не удалось загрузить смену').waitFor();
  const card = page.locator('.cal-booking[data-id="mismatch"]');
  await card.waitFor();
  assert.equal(await card.locator('.cal-booking-audit').count(), 0);
}, { failed: true, omitConflicts: true }));

for (const timezone of ['Asia/Yekaterinburg', '+05:00']) {
  test(`Журнал: переход через полночь в зоне клиники ${timezone}, а не браузера`, () => scenario('journal', async ({page}) => {
    const audit = page.locator('#journalShiftConflicts');
    await audit.locator('summary').click();
    await audit.getByRole('button', { name: /23:45–00:05 · За полночь.*Вне часов смены/ }).waitFor();
    await page.locator('.cal-booking[data-id="crossing"]').getByText('23:45–00:05', { exact: true }).waitFor();
    assert.equal(await audit.getByRole('button', { name: /До полуночи/ }).count(), 0);
  }, { timezone, midnight: true }));
}

for (const options of [{}, { omitTimezone: true }]) {
  test(`Журнал: не объявляет конфликт без ответа API о смене (${options.omitTimezone ? 'без зоны' : 'с валидной зоной'})`, () => scenario('journal', async ({page}) => {
    await page.locator('.cal-master-head').getByText(/10:00.*18:00.*Каспийск/).waitFor();
    const card = page.locator('.cal-booking[data-id="mismatch"]');
    await card.waitFor();
    assert.equal(await card.locator('.cal-booking-audit').count(), 0);
  }, { ...options, omitConflicts: true }));
}

test('Журнал: использует ответ SQL о повторяющемся часе DST, а не сравнивает настенные часы', () => scenario('journal', async ({page}) => {
  await page.locator('.cal-master-head').getByText(/02:30.*04:00.*Каспийск/).waitFor();
  const audit = page.locator('#journalShiftConflicts');
  await audit.locator('summary').click();
  assert.deepEqual((await audit.getByRole('button').allTextContents()).map(text => text.split(' · ').slice(2)),
    [['Первое вхождение', 'Каспийск', 'Вне часов смены']]);
  const first = page.locator('.cal-booking[data-id="first-fold"]');
  const second = page.locator('.cal-booking[data-id="second-fold"]');
  await first.getByText('02:45–02:55', { exact: true }).waitFor();
  await second.getByText('02:45–02:55', { exact: true }).waitFor();
  assert.equal((await first.boundingBox()).y, (await second.boundingBox()).y);
  assert.ok((await first.boundingBox()).x < (await second.boundingBox()).x);
}, { timezone: 'Europe/Berlin', dst: true }));

test('Журнал: использует результат расчёта API, даже если отдельно не загрузились часы для шапки', () => scenario('journal', async ({page}) => {
  await page.locator('.cal-master-head').getByText('Не удалось загрузить смену').waitFor();
  await page.locator('.cal-booking[data-id="mismatch"]').getByText('Вне часов смены').waitFor();
}, { failed: true, omitTimezone: true }));

test('График: конфликт сохраняет черновик и объясняет, что проверить', () => scenario('schedule', async ({page, date, writes}) => {
  await page.locator(`.sch-cell[data-iso="${date}"][data-master-id="m0"]`).click();
  await page.fill('#schTimeFrom', '11:00');
  await page.click('#schApplyTime');
  const error = page.locator('#schSaveErrors');
  await error.getByText(/активных записей — 1/).waitFor();
  await error.getByText(/Проверьте записи в журнале/).waitFor();
  assert.equal(await page.locator('#schSave').isEnabled(), true);
  assert.equal(writes.length, 1);
}));

test('График: история сохраняет контекст сотрудника и показывает состояние до и после', () => scenario('schedule', async ({page}) => {
  await page.getByText('История смен', { exact: true }).click();
  await page.selectOption('#schHistoryMaster', 'm0');
  const history = page.locator('#schHistoryResults');
  await history.getByText(/Нет смены.*10:00.*18:00.*Каспийск/).waitFor();
  await history.getByText(/editor-1/).waitFor();
}));

test('График: смена без города не считается пустой ячейкой Москвы', () => scenario('schedule', async ({page, date, writes}) => {
  await page.selectOption('#schCity', 'Москва');
  const notice = page.locator('#schAuditNotice');
  await notice.getByText(/Без города: 1/).waitFor();
  const cell = page.locator(`.sch-cell[data-iso="${date}"][data-master-id="m1"]`);
  await cell.waitFor();
  assert.equal(await cell.getAttribute('title'), 'Без города');
  assert.equal((await cell.textContent()).trim(), '');
  await cell.click();
  assert.equal(await page.locator('#schEditPanel').isVisible(), false);
  await notice.getByRole('button', {name:'Показать все города'}).click();
  await cell.locator('.sch-off-mark').getByText('—', {exact:true}).waitFor();
  assert.match(await cell.getAttribute('title'), /Выходной/);
  assert.deepEqual(writes, []);
}));

test('График: пустые ячейки без текста, часы в две строки, история компактной кнопкой', () => scenario('schedule', async ({page, date}) => {
  const working = page.locator(`.sch-cell[data-iso="${date}"][data-master-id="m0"]`);
  await working.getByText('10:00', {exact:true}).waitFor();
  assert.deepEqual(await working.locator(':scope > div').allTextContents(), ['10:00','18:00']);
  assert.match(await working.getAttribute('title'), /Каспийск/);
  const empty = page.locator('.sch-cell.empty').first();
  assert.equal((await empty.textContent()).trim(), '');
  assert.equal(await empty.getAttribute('title'), 'Нет смены');
  const history = page.locator('#schHistory > summary');
  assert.ok((await history.boundingBox()).width < 180);
  assert.equal(await page.locator('#schHistoryResults').isVisible(), false);
  assert.equal(await working.evaluate(el => getComputedStyle(el).borderRightColor), 'rgb(22, 132, 124)');
  if (process.env.SAMAYA_SCHEDULE_STYLE_SCREENSHOT) {
    await working.evaluate(el => el.scrollIntoView({block:'nearest', inline:'center'}));
    await page.screenshot({path:process.env.SAMAYA_SCHEDULE_STYLE_SCREENSHOT, animations:'disabled'});
  }
}));

test('График: город скрывает сотрудников другой площадки в сетке и списке', () => scenario('schedule', async ({page, date, writes}) => {
  const onlyKaspiysk = page.locator(`.sch-cell[data-iso="${date}"][data-master-id="m2"]`);
  await onlyKaspiysk.waitFor({state:'attached'});
  await page.selectOption('#schCity', 'Москва');
  await onlyKaspiysk.waitFor({state:'detached'});
  await page.locator('#schMasterFilterTrigger').click();
  assert.equal(await page.locator('#schMfGroups [data-master-id="m2"]').count(), 0);
  assert.equal(await page.locator('#schMfGroups [data-master-id="m0"]').count(), 1);
  await page.locator('#schMasterFilterTrigger').click();
  await page.selectOption('#schCity', 'Каспийск');
  await onlyKaspiysk.waitFor({state:'attached'});
  assert.deepEqual(writes, []);
}));

test('Журнал: город фильтрует сотрудников по карточке и не показывает часы чужой смены', () => scenario('journal', async ({page,writes}) => {
  const headers = page.locator('.cal-master-name');
  await headers.getByText('Без смены', {exact:true}).waitFor();
  await page.selectOption('#journalCity','Москва');
  assert.deepEqual(await headers.allTextContents(), ['Смена','Выходной']);
  await page.locator('.cal-master-head').filter({has:page.locator('.cal-master-name').filter({hasText:/^Смена$/})}).getByText('Нет смены в Москве',{exact:true}).waitFor();
  await page.locator('#jrnMasterFilterTrigger').click();
  assert.equal(await page.locator('#jrnMfGroups [data-jmaster-cb="m2"], #jrnMfGroups [data-jmaster-cb="m3"]').count(),0);
  await page.selectOption('#journalCity','Каспийск');
  assert.deepEqual(await headers.allTextContents(), ['Смена','Выходной','Без смены']);
  await page.locator('.cal-master-hours').getByText('10:00–18:00 · Каспийск',{exact:true}).waitFor();
  await page.selectOption('#journalCity','');
  assert.equal(await headers.count(),4);
  assert.deepEqual(writes, []);
}));
