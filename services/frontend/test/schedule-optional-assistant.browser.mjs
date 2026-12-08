// Собранный график: смена без пары, позднее назначение и независимая правка часов.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const { chromium } = await import(process.env.SAMAYA_PLAYWRIGHT_PATH || 'playwright');
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const dist = new URL('../dist/', import.meta.url).pathname;
const masters = [
  { id: 'm1', display_name: 'Врач Тестовый', is_active: true, provides_services: true },
  { id: 'a1', display_name: 'Ассистент Тестовый', is_active: true, provides_services: false },
];
try {
  for (const width of [320, 393, 768, 1280]) {
    const page = await browser.newPage({ viewport: { width, height: 900 }, timezoneId: 'Europe/Moscow' });
    const shifts = new Map(), writes = [], errors = [];
    let assignments = [];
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
            if (id === 'all') assignments = body.items.filter(it => it.assistant_id && it.master_id);
            else for (const it of body.items) shifts.set(id + '|' + it.work_date, { ...shifts.get(id + '|' + it.work_date), ...it });
            data = { updated: body.items.length };
          } else if (id === 'all') data = { items: assignments };
          else data = { items: [...shifts].filter(([key]) => key.startsWith(id + '|')).map(([, it]) => it) };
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
    try {
      await page.goto('http://samaya.test/#schedule');
      const cell = page.locator('.sch-cell[data-master-id="m1"]').first();
      await cell.waitFor();
      const date = await cell.getAttribute('data-iso');
      await cell.click();
      assert.equal(await page.locator('#schAssistMaster').inputValue(), '', 'Первый ассистент не выбирается автоматически');
      await page.locator('#schEditCity').selectOption('Москва');
      await page.locator('#schTimeFrom').fill('09:00');
      await page.locator('#schTimeTo').fill('18:00');
      await page.locator('#schApplyTime').click();
      await page.waitForFunction(() => document.getElementById('schSave').textContent === 'Сохранено');
      assert.equal(shifts.get('m1|' + date)?.start_time, '09:00');
      assert.equal(shifts.get('m1|' + date)?.city, 'Москва');
      assert.deepEqual(assignments, []);
      assert.equal(writes.length, 1, 'Создание смены не отправляет прикрепление');
      await cell.click();
      await page.locator('#schAssistMaster').selectOption('a1');
      await page.locator('#schAssistApply').click();
      await page.waitForFunction(() => document.querySelector('.sch-cell[data-master-id="m1"] .is-helper'));
      assert.deepEqual(assignments, [{ work_date: date, assistant_id: 'a1', master_id: 'm1' }]);
      await cell.click();
      assert.equal(await page.locator('#schAssistMaster').inputValue(), 'a1');
      await page.locator('#schTimeTo').fill('19:00');
      await page.locator('#schApplyTime').click();
      await page.waitForFunction(() => document.getElementById('schSave').textContent === 'Сохранено');
      assert.equal(shifts.get('m1|' + date).end_time, '19:00');
      assert.equal(assignments[0].assistant_id, 'a1', 'Правка часов не снимает пару');
      assert.equal(writes.filter(w => w.path.endsWith('/assistants/all')).length, 1);
      await cell.click();
      assert.match(await page.locator('#schAssistBlock').innerText(), /Ассистент необязателен/, 'Явно сообщаем, что шаг можно пропустить');
      assert.match(await page.locator('#schAssistBlock').innerText(), /назначить позже/, 'Объясняем позднее назначение');
      await page.locator('#schAssistMaster').selectOption('');
      await page.locator('#schAssistApply').click();
      await page.waitForFunction(() => !document.querySelector('.sch-cell[data-master-id="m1"] .is-helper'));
      assert.deepEqual(assignments, [], 'Явный пустой выбор снимает прикрепление');
      assert.deepEqual(errors, []);
      if (process.env.SAMAYA_SCREENSHOT_DIR) {
        await cell.click();
        await page.locator('#schAssistBlock').scrollIntoViewIfNeeded();
        await page.screenshot({ path: `${process.env.SAMAYA_SCREENSHOT_DIR}/schedule-optional-assistant-${width}.png`, fullPage: true });
        const box = await page.locator('#schAssistMaster').boundingBox();
        assert.ok(box && box.x >= 0 && box.x + box.width <= width + 1, 'Поле назначения помещается по ширине');
      }
      console.log(JSON.stringify({ width, passed: true, createWithoutAssistant: true, assignLater: true, retainOnTimeEdit: true, explicitClear: true }));
    } finally { await page.close(); }
  }
} finally { await browser.close(); }
