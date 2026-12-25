import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

const { chromium } = await import(process.env.SAMAYA_PLAYWRIGHT_PATH || 'playwright');
const origin = 'http://samaya.test';
const date = '2027-02-04';
const schedule = '/api/salons/schedule/m1';
const jwt = suffix => `e30.${Buffer.from(JSON.stringify({ role: 'owner', exp: 4102444800 })).toString('base64url')}.${suffix}`;
const off = city => ({ is_day_off: true, start_time: null, end_time: null, city });

async function run(check) {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const context = await browser.newContext({ timezoneId: 'Europe/Moscow' });
  context.setDefaultTimeout(4500);
  const writes = [], errors = [], events = [];
  let account = 'A', expire = false, holdsRead;
  let effectiveShift = null;
  const a = await context.newPage(), b = await context.newPage();
  for (const page of [a, b]) {
    page.on('pageerror', e => errors.push(e.message));
    await page.clock.setFixedTime(new Date('2027-02-01T10:00:00+03:00'));
  }
  await context.route('**/*', async route => {
    const req = route.request(), u = new URL(req.url());
    if (u.origin !== origin) return route.abort();
    const reply = (json, status = 200) => route.fulfill({ json, status });
    const path = u.pathname;
    if (req.method() === 'OPTIONS') return reply({});
    if (path === '/api/auth/login' && req.method() === 'POST') {
      const email = req.postDataJSON().email;
      return reply({ access_token: jwt(account), refresh_token: `refresh-${account}`, user: { role: 'owner', id: email, full_name: email } });
    }
    if (path === '/api/auth/refresh') {
      events.push(['refresh', req.postDataJSON()]);
      return reply({ access_token: jwt('A-rotated'), refresh_token: 'refresh-rotated' });
    }
    const token = (await req.headerValue('authorization'))?.split('.').at(-1);
    if (path === schedule && req.method() === 'PUT') {
      const body = req.postDataJSON();
      writes.push({ token, body });
      effectiveShift = { ...body.items[0], start_time: `${body.items[0].start_time}:00`, end_time: `${body.items[0].end_time}:00` };
      return reply({ updated: 1 });
    }
    if (path === schedule && u.searchParams.get('from') === date && u.searchParams.get('to') === date) {
      if (expire && token === 'A') { expire = false; return reply({ error: 'expired' }, 401); }
      if (holdsRead && token === 'A') { const hold = holdsRead; holdsRead = null; hold.entered(); await hold.gate; }
      // Одинаковый день проходит повторный GET даже после смены сессии, если клиент не проверяет поколение.
      return reply({ items: [effectiveShift || { ...off(null), work_date: date }] });
    }
    if (path === '/api/salons/masters') return reply({ items: [{ id: 'm1', display_name: 'Тестовый врач', is_active: true, provides_services: true }] });
    if (path === '/api/salons/services') return reply({ items: [{ id: 's1', name: 'Процедура', duration_minutes: 60, price: 500, is_active: true }] });
    if (path === '/api/salons/schedule/organization-hours') return reply({ date, city: 'Москва', status: 'open', start_time: '10:00', end_time: '18:00' });
    if (/^\/api\/bookings\/(staff-)?slots$/.test(path)) return reply({ items: [{ starts_at: `${date}T10:00:00+03:00` }], meta: { timezone: 'Europe/Moscow', ...((!effectiveShift || effectiveShift.is_day_off) && { schedule: 'day_off_or_missing' }) } });
    if (path.startsWith('/api/')) return reply({ items: [] });
    try {
      const file = path === '/' ? 'index.html' : path.slice(1);
      await route.fulfill({ body: await readFile(new URL(`../dist/${file}`, import.meta.url)), contentType: file.endsWith('.js') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : 'text/html' });
    } catch { await route.fulfill({ status: 404, body: '' }); }
  });
  const signIn = async (page, email) => {
    await page.locator('#loginId').fill(email);
    await page.locator('#loginPwd').fill('browser-fixture-password');
    await page.locator('#loginForm button[type="submit"]').click();
    await page.waitForFunction(access => localStorage.getItem('access_token') === access, jwt(account));
  };
  const start = async page => {
    await page.goto(`${origin}/#journal`);
    await page.locator('#addBookingToggle').click();
    await page.locator('#bCity').selectOption('Москва');
    await page.locator('.bk-combo-trigger').click();
    await page.locator('.bk-combo-opt[data-service-id="s1"]').click();
    await page.locator('#bDate').fill(date);
    await page.locator('#bDate').dispatchEvent('change');
  };
  const prepare = async page => {
    const panel = page.locator('.bk-schedule-setup');
    await panel.locator('[name="shift_city"]').selectOption('Москва');
    await page.waitForFunction(() => document.querySelector('[name="shift_start"]')?.value === '10:00');
    await page.getByRole('button', { name: 'Заменить выходной сменой', exact: true }).click();
    const confirm = page.getByRole('button', { name: 'Да, продолжить', exact: true });
    await confirm.waitFor();
    return confirm;
  };
  try {
    for (const page of [a, b]) await page.goto(`${origin}/#profile`);
    await signIn(a, 'a@example.test');
    await b.reload();
    const relogin = async same => {
      await b.locator('#sidebarLogoutBtn').click();
      account = 'B';
      await signIn(b, same ? 'a@example.test' : 'b@example.test');
      await a.waitForFunction(access => localStorage.getItem('access_token') === access, jwt(account));
    };
    const holdRead = () => {
      let entered, release;
      const waiting = new Promise(resolve => { entered = resolve; });
      const gate = new Promise(resolve => { release = resolve; });
      holdsRead = { entered, gate };
      return { waiting, release };
    };
    const setDayOff = city => { effectiveShift = { ...off(city), work_date: date }; };
    await check({ a, b, start, prepare, relogin, writes, events, holdRead, setDayOff, expire: () => { expire = true; } });
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
}

for (const same of [false, true]) {
  test(`Две вкладки: старое подтверждение не отправляет PUT после ${same ? 'повторного входа того же сотрудника' : 'смены пользователя'}, новое сохраняет`, () => run(async ({ a, b, start, prepare, relogin, writes, setDayOff }) => {
    if (same) {
      await a.addInitScript(() => {
        // Общий localStorage уже новый, но вкладка ещё не обработала уведомление.
        // Проверяем защиту обработчика подтверждения независимо от закрытия DOM.
        window.addEventListener('storage', event => {
          if (event.key === 'auth_session') event.stopImmediatePropagation();
        }, { capture: true });
      });
      await a.reload();
    }
    await start(a);
    const oldConfirm = await prepare(a);
    await relogin(same);
    if (same) assert.equal(await oldConfirm.isVisible(), true);
    if (await oldConfirm.isVisible()) {
      await oldConfirm.click();
      // Ждём окончания обработчика: он мог закрыть форму, отклонить действие или отправить PUT.
      await a.waitForFunction(() => document.querySelector('#addBookingBlock').hidden || !document.querySelector('.bk-schedule-setup button')?.disabled);
    }
    assert.deepEqual(writes, [], 'Снимок A не должен отправляться с токеном B');
    setDayOff('Москва');
    await start(b);
    await (await prepare(b)).click();
    await b.locator('#bSlots').getByText(/Свободных стартов/).waitFor();
    assert.deepEqual(writes, [{ token: 'B', body: { items: [{ work_date: date, start_time: '10:00', end_time: '18:00', city: 'Москва', is_day_off: false, expected: off('Москва') }] } }]);
  }));
}

test('Запоздалый GET формы не создаёт панель после смены сессии в соседней вкладке', () => run(async ({ a, start, relogin, holdRead, writes }) => {
  const hold = holdRead();
  await start(a);
  await hold.waiting;
  const pendingResponse = a.waitForResponse(response => {
    const url = new URL(response.url());
    return url.pathname === schedule && url.searchParams.get('from') === date && url.searchParams.get('to') === date;
  });
  try { await relogin(false); } finally { hold.release(); }
  await (await pendingResponse).finished();
  await a.waitForFunction(() => document.querySelector('#addBookingBlock').hidden || /Сессия изменилась|Не удалось проверить график|Заменить выходной сменой/.test(document.querySelector('#bSlots').textContent));
  assert.equal(await a.locator('#addBookingBlock').isVisible(), false, 'Форма старого сеанса закрыта, а не оставлена для нового входа');
  assert.equal(await a.locator('.bk-schedule-setup').count(), 0);
  assert.deepEqual(writes, []);
}));

test('Штатный refresh не инвалидирует подтверждение в том же сеансе', () => run(async ({ a, start, prepare, writes, events, expire }) => {
  await start(a);
  const confirm = await prepare(a);
  expire();
  await confirm.click();
  await a.locator('#bSlots').getByText(/Свободных стартов/).waitFor();
  assert.deepEqual(events, [['refresh', { refresh_token: 'refresh-A' }]]);
  assert.deepEqual(writes.map(r => [r.token, r.body.items[0].expected]), [['A-rotated', off(null)]]);
}));
