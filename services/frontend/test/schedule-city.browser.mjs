import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const { chromium } = await import(process.env.SAMAYA_PLAYWRIGHT_PATH || 'playwright');
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const dist = new URL('../dist/', import.meta.url).pathname;
async function scenario(work_cities, check, corrupt = false, initialShift = null) {
  const masters = [{ id: 'm1', display_name: 'Тест', is_active: true, provides_services: true, work_cities }];
  const shifts = new Map();
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Moscow' });
  try {
    page.setDefaultTimeout(4000);
    const writes = [], errors = [], reads = [];

    page.on('pageerror', e => errors.push(e.message));
    await page.route('**/*', async route => {
      const req = route.request(), u = new URL(req.url());
      if (u.hostname !== 'samaya.test') return route.abort();
      if (u.pathname.startsWith('/api/')) {
        let data = { items: [] };
        if (u.pathname === '/api/salons/masters') data = { items: masters };
        if (u.pathname.startsWith('/api/salons/schedule/')) {
          const id = u.pathname.split('/').at(-1);
          if (req.method() === 'PUT') {
            const body = req.postDataJSON(); writes.push({ path: u.pathname, body });
            for (const it of body.items) shifts.set(it.work_date, {
              ...it, city: corrupt ? null : it.city ?? null,
              start_time: it.start_time ?? null, end_time: it.end_time ?? null,
            });
            data = { updated: body.items.length };
          } else if (id !== 'all') {
            if (initialShift && !shifts.size) {
              const work_date = u.searchParams.get('from');
              shifts.set(work_date, { work_date, ...initialShift });
            }
            reads.push(u.searchParams.get('city'));
            data = { items: [...shifts.values()].filter(it => !reads.at(-1) || it.city === reads.at(-1)) };
          }
        }
        return route.fulfill({ json: data });
      }
      const file = u.pathname === '/' ? 'index.html' : u.pathname.slice(1);
      try { await route.fulfill({ body: await readFile(dist + file), contentType: file.endsWith('.js') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : 'text/html' }); }
      catch { await route.fulfill({ status: 404, body: '' }); }
    });
    await page.addInitScript(() => {
      localStorage.setItem('access_token', 'e30.' + btoa(JSON.stringify({ role: 'owner', exp: 4102444800 })) + '.test');
      localStorage.setItem('user', JSON.stringify({ id: 'u1', role: 'owner', full_name: 'Тест' }));
    });
    await page.goto('http://samaya.test/#schedule');
    const cell = page.locator('.sch-cell[data-master-id="m1"]').first();
    await cell.waitFor();
    const apply = () => page.click('#schApplyTime');
    const saved = () => page.waitForFunction(() => document.querySelector('#schSave').textContent === 'Сохранено');
    await check({ page, cell, apply, saved, writes, reads, shifts });
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
}
try {
  await scenario(['Москва', 'Каспийск'], async ({ page, cell, apply, writes, saved }) => {
    await cell.click();
    await apply();
    assert.equal(await page.locator('#schSelCount').textContent(), '1', 'Без города выделение должно сохраниться');
    await page.getByText(/Выберите город/).first().waitFor();
    assert.equal(writes.length, 0);
    await page.selectOption('#schEditCity', 'Каспийск');
    await apply();
    await saved();
    assert.equal(writes.length, 1);
    assert.equal(writes[0].body.items[0].city, 'Каспийск');
  });
  await scenario(['Каспийск'], async ({cell, apply, saved, writes, reads, page}) => {
    await cell.click(); await apply(); await saved();
    const item = writes[0].body.items[0];
    assert.equal(item.city, 'Каспийск'); assert.equal(item.expected, null);
    assert.ok(reads.length >= 2);
    await cell.click(); await page.fill('#schTimeFrom', '11:00'); await apply(); await saved();
    assert.deepEqual(writes[1].body.items[0].expected, {city:'Каспийск',start_time:'10:00',end_time:'20:00',is_day_off:false});
  });
  const legacy = { city: null, is_day_off: false, start_time: '10:00:00', end_time: '20:00:00' };
  await scenario(['Каспийск'], async ({ page, cell, apply, saved, writes, shifts }) => {
    await cell.click();
    await page.selectOption('#schEditCity', 'keep');
    await page.fill('#schTimeFrom', '11:00');
    await apply(); await saved();
    assert.equal(writes.length, 1);
    assert.equal(writes[0].path, '/api/salons/schedule/m1');
    const item = writes[0].body.items[0];
    assert.deepEqual(item.expected, legacy);
    assert.equal(item.city, null);
    assert.equal(shifts.get(item.work_date).start_time, '11:00');
    assert.equal(shifts.get(item.work_date).city, null);
  }, false, legacy);
  await scenario(null, async ({ page, cell, apply, writes }) => {
    await cell.click(); await apply();
    await page.getByText(/Выберите город смены/).first().waitFor();
    assert.equal(writes.length, 0);
  }, false, { city: null, is_day_off: true, start_time: null, end_time: null });
  await scenario(null, async ({page, writes}) => {
    await page.click('#schApplyTemplate');
    await page.getByText(/Выберите город графика/).first().waitFor();
    assert.equal(writes.length,0);
  });
  await scenario(['Москва'], async ({cell, apply, page, writes}) => {
    await cell.click(); await apply();
    await page.getByText(/Не удалось подтвердить смену/).first().waitFor();
    assert.equal(writes.length,1);
    assert.equal(await page.locator('#schSave').isDisabled(),false);
  },true);
} finally { await browser.close(); }