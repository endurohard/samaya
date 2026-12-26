// Собранная CRM, изолированный HTTP-контракт; внешние запросы запрещены.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test, after } from 'node:test';

const { chromium } = await import(process.env.SAMAYA_PLAYWRIGHT_PATH || 'playwright');
const browser = await chromium.launch({ channel: 'chrome', headless: true });
after(() => browser.close());
const origin = 'http://samaya.test';
const api = '/api/inventory/low-stock/';
const recipient = '11111111-1111-4111-8111-111111111111';
const other = '22222222-2222-4222-8222-222222222222';
const people = [{ id: recipient, name: 'Тестовый ответственный' }, { id: other, name: 'Другой сотрудник' }];
const fixtureVersion = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const item = { id: 'notice-1', product_name: 'Тестовые простыни', unit: 'шт', stock_qty: '2.5', min_stock: '4', created_at: '2026-12-25T10:00:00Z' };
const mine = { items: [item], assigned: true, telegram_connected: false };
const command = '/warehouse_link fixture-code';
const token = (id, permissions, role = 'master') => 'e30.' + Buffer.from(JSON.stringify({ sub: id, role, permissions, exp: 4102444800 })).toString('base64url') + '.fixture';
const accounts = {
  manager: { id: 'manager', role: 'admin', token: token('manager', { 'inventory.view': true, 'inventory.manage': true }, 'admin') },
  reader: { id: 'reader', role: 'admin', token: token('reader', { 'inventory.view': true, 'inventory.manage': false }, 'admin') },
  recipient: { id: recipient, role: 'master', token: token(recipient, {}) },
  other: { id: other, role: 'master', token: token(other, {}) },
  patient: { id: 'patient', role: 'client', token: token('patient', {}, 'client') },
};
function writeSession({ account, generation }) {
  localStorage.setItem('auth_session', generation);
  localStorage.setItem('user', JSON.stringify({ id: account.id, role: account.role, full_name: 'Фикстура' }));
  localStorage.setItem('access_token', account.token);
}
async function fixture(t, account, hash, handle, { width = 1280, suppressSessionEvents = false, staff = [] } = {}) {
  const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width < 400 });
  t.after(() => context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('dialog', dialog => { errors.push(`Нативный диалог: ${dialog.type()}`); void dialog.dismiss(); });
  await context.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname.startsWith(api)) {
      const who = Object.keys(accounts).find(key => `Bearer ${accounts[key].token}` === request.headers().authorization);
      return handle(url.pathname.slice(api.length), request, route, who);
    }
    if (url.pathname === '/api/salons/masters') return route.fulfill({ json: { items: staff } });
    if (url.pathname.startsWith('/api/salons/masters/')) {
      const person = staff.find(m => url.pathname === `/api/salons/masters/${m.id}`);
      if (person) return route.fulfill({ json: person });
    }
    if (url.pathname.startsWith('/api/')) return route.fulfill({ json: { items: [] } });
    const file = url.pathname === '/' || url.pathname === '/session-writer' ? 'index.html' : url.pathname.slice(1);
    if (url.pathname === '/session-writer') return route.fulfill({ contentType: 'text/html', body: '<!doctype html>' });
    const types = { js: 'text/javascript', css: 'text/css', html: 'text/html' };
    try {
      const body = await readFile(new URL(`../dist/${file}`, import.meta.url));
      return route.fulfill({ body, contentType: types[file.split('.').at(-1)] });
    } catch { return route.fulfill({ status: 404 }); }
  });
  if (suppressSessionEvents) await page.addInitScript(() => {
    window.addEventListener('storage', event => event.stopImmediatePropagation(), true);
    document.addEventListener('visibilitychange', event => event.stopImmediatePropagation(), true);
  });
  await page.addInitScript(writeSession, { account, generation: 'session-one' });
  await page.goto(`${origin}/#${hash}`);
  await page.locator(`section.view[data-view="${hash}"]`).waitFor();
  t.after(() => assert.deepEqual(errors, []));
  return { page, context };
}

const heading = 'Критические остатки';
const unassigned = { assigned: false, items: [], telegram_connected: false };

test('Карточка сотрудника меняет штатное назначение, не сохраняя поля профиля', async t => {
  const staff = [recipient, other, null].map((id, i) => ({ id: fixtureVersion(i+40), user_id: id, is_active:true,
    first_name:`Сотрудник ${i+1}`, display_name:`Сотрудник ${i+1}`, position:'Администратор' }));
  let assigned = other, version = fixtureVersion(20);
  const writes = [];
  const { page } = await fixture(t, accounts.manager, 'masters', (path, req, route) => {
    if (path === 'mine') return route.fulfill({ json: unassigned });
    if (req.method() === 'PUT') {
      const data = req.postDataJSON();
      writes.push(data);
      assert.equal(data.expected_assignment_id, version);
      assigned = data.user_id; version = fixtureVersion(20+writes.length);
    }
    return route.fulfill({ json:{ user_id:assigned, assignment_id:version, employee_options:people, telegram_connected:assigned===recipient } });
  }, { staff });
  const modal = page.locator('#mcModal');
  const warehouse = modal.locator('#mcWarehouse');
  await page.locator('#mastersList').getByText('Сотрудник 1',{exact:true}).click();
  await warehouse.getByText('Другой сотрудник',{exact:false}).waitFor();
  await modal.getByLabel('Имя *').fill('Черновик');
  await warehouse.getByRole('button',{name:'Назначить ответственным'}).click();
  assert.equal(writes.length,0);
  await warehouse.getByRole('button',{name:'Подтвердить замену'}).click();
  await warehouse.getByText('Telegram подключён',{exact:false}).waitFor();
  assert.equal(await modal.getByLabel('Имя *').inputValue(),'Черновик');
  await warehouse.getByRole('button',{name:'Снять назначение'}).click();
  await warehouse.getByText('Ответственный не назначен',{exact:false}).waitFor();
  assert.deepEqual(writes,[{ user_id:recipient, expected_assignment_id:fixtureVersion(20) },{ user_id:null, expected_assignment_id:fixtureVersion(21) }]);
  await modal.getByRole('button',{name:'Закрыть',exact:true}).click();
  await modal.getByRole('button',{name:'Не сохранять и закрыть'}).click();
  await page.locator('#mastersList').getByText('Сотрудник 3',{exact:true}).click();
  await warehouse.getByText('Сначала привяжите учётную запись',{exact:false}).waitFor();
  assert.equal(await warehouse.getByRole('button',{name:'Назначить ответственным'}).isVisible(),false);
  const { page: readerPage } = await fixture(t, accounts.reader, 'masters', (path, req, route) => {
    assert.equal(path, 'mine', 'Сотрудник без управления не запрашивает настройку');
    return route.fulfill({ json: unassigned });
  }, { staff });
  await readerPage.locator('#mastersList').getByText('Сотрудник 1',{exact:true}).click();
  await readerPage.locator('#mcModal').waitFor();
  assert.equal(await readerPage.locator('#mcWarehouse').isVisible(),false);
});

test('Карточка не повторяет старое назначение после 409 и следующая запись берёт новую версию', async t => {
  const person = { id: fixtureVersion(40), user_id: recipient, is_active:true, display_name:'Карточка сотрудника' };
  let conflict = false;
  const writes = [];
  const { page } = await fixture(t, accounts.manager, 'masters', (path, req, route) => {
    if (path === 'mine') return route.fulfill({ json: unassigned });
    if (req.method() === 'PUT') {
      writes.push(req.postDataJSON());
      if (!conflict) { conflict=true; return route.fulfill({status:409,json:{code:'ASSIGNMENT_CHANGED'}}); }
    }
    return route.fulfill({ json:{ user_id:writes.length===2?recipient:conflict?other:null,
      assignment_id:conflict?fixtureVersion(30+writes.length):null, employee_options:people,telegram_connected:false } });
  }, { staff:[person], width:393 });
  await page.locator('#mastersList').getByText(person.display_name,{exact:true}).tap();
  const panel = page.locator('#mcWarehouse');
  const assign = panel.getByRole('button',{name:'Назначить ответственным'});
  await assign.tap();
  await panel.getByText('Ответственный изменился.',{exact:false}).waitFor();
  assert.deepEqual(writes,[{user_id:recipient,expected_assignment_id:null}]);
  await assign.tap();
  await panel.getByRole('button',{name:'Подтвердить замену'}).tap();
  await panel.getByRole('button',{name:'Снять назначение'}).waitFor();
  assert.deepEqual(writes[1],{user_id:recipient,expected_assignment_id:fixtureVersion(31)});
});

test('Менеджер назначает, меняет и снимает ответственного без Telegram ID', async t => {
  let selected = null;
  const writes = [];
  const { page } = await fixture(t, accounts.manager, 'inventory', (path, req, route, who) => {
    assert.equal(who, 'manager');
    if (path === 'mine') return route.fulfill({ json: unassigned });
    assert.equal(path, 'config');
    if (req.method() === 'PUT') {
      writes.push(req.postDataJSON());
      selected = writes.at(-1).user_id;
    }
    return route.fulfill({ json: { user_id: selected, assignment_id: writes.length ? fixtureVersion(writes.length) : null,
      employee_options: people, telegram_connected: selected === other } });
  });
  const select = page.getByLabel('Ответственный сотрудник');
  await select.waitFor({ timeout: 3000 });
  const card = page.locator('#inventoryLowStockConfig');
  const save = card.getByRole('button', { name: 'Сохранить' });
  for (const [value, status] of [[recipient, 'Telegram не подключён'], [other, 'Telegram подключён'], ['', 'Ответственный не назначен']]) {
    await select.selectOption(value);
    await save.click();
    await card.getByText(status, { exact: true }).waitFor();
    await card.getByText('Настройка сохранена.', { exact: true }).waitFor();
  }
  assert.deepEqual(writes, [{ user_id: recipient, expected_assignment_id: null },
    { user_id: other, expected_assignment_id: fixtureVersion(1) }, { user_id: null, expected_assignment_id: fixtureVersion(2) }]);
});

test('Конфликт назначения перечитывает версию и не повторяет старый PUT', async t => {
  const firstVersion = '33333333-3333-4333-8333-333333333333';
  const secondVersion = '44444444-4444-4444-8444-444444444444';
  const lastVersion = '55555555-5555-4555-8555-555555555555';
  let version = firstVersion;
  let selected = null;
  const writes = [];
  let reads = 0;
  const { page } = await fixture(t, accounts.manager, 'inventory', (path, req, route) => {
    if (path === 'mine') return route.fulfill({ json: unassigned });
    assert.equal(path, 'config');
    if (req.method() === 'PUT') {
      writes.push(req.postDataJSON());
      if (writes.length === 1) {
        version = secondVersion;
        selected = other;
        return route.fulfill({ status: 409, json: { code: 'ASSIGNMENT_CHANGED' } });
      }
      version = lastVersion;
      selected = writes.at(-1).user_id;
    } else ++reads;
    return route.fulfill({ json: { assignment_id: version, user_id: selected, employee_options: people, telegram_connected: false } });
  });
  const select = page.getByLabel('Ответственный сотрудник');
  const save = page.locator('#inventoryLowStockSave');
  await select.selectOption(recipient);
  await save.click();
  await page.waitForFunction(() => document.getElementById('apiLog').textContent.includes('409'));
  assert.deepEqual(writes, [{ user_id: recipient, expected_assignment_id: firstVersion }]);
  await page.waitForFunction(expected => document.getElementById('inventoryLowStockUser').value === expected, other);
  assert.equal(await save.isDisabled(), true);
  assert.match(await page.locator('#inventoryLowStockMessage').textContent(), /назначение изменилось/i);
  assert.equal(reads, 2);
  assert.equal(writes.length, 1);
  await select.selectOption(recipient);
  await save.click();
  await page.getByText('Настройка сохранена.', { exact: true }).waitFor();
  assert.deepEqual(writes[1], { user_id: recipient, expected_assignment_id: secondVersion });
});

test('Ответственный без склада видит порог и подключает Telegram в личном кабинете', async t => {
  let connected = false;
  let items = [item];
  const requests = [];
  const { page } = await fixture(t, accounts.recipient, 'today', (path, req, route, who) => {
    assert.equal(who, 'recipient');
    requests.push([req.method(), path]);
    if (path === 'mine') return route.fulfill({ json: { ...mine, items, telegram_connected: connected } });
    assert.equal(path, 'link');
    assert.equal(req.method(), 'POST');
    assert.deepEqual(req.postDataJSON(), { telegram_user_id: '123456' });
    return route.fulfill({ json: { command, bot_username: '@SamayaFixtureBot' } });
  }, { width: 393 });
  await page.getByRole('button', { name: /Критические остатки: 1/ }).waitFor({ timeout: 3000 });
  assert.equal(await page.locator('.nav-item[data-view="inventory"]').isVisible(), false);
  await page.getByRole('heading', { name: heading }).waitFor();
  await page.getByRole('button', { name: /Критические остатки: 1/ }).tap();
  const card = page.locator('#lowStockCabinet');
  await card.getByText(item.product_name, { exact: true }).waitFor();
  assert.match(await card.innerText(), /Остаток: 2,5 шт.*Минимум: 4 шт/s);
  await card.getByLabel('Ваш Telegram ID').fill('-123456');
  await card.getByRole('button', { name: 'Получить команду для Telegram' }).tap();
  await card.getByText('Укажите числовой ID личного аккаунта Telegram.', { exact: true }).waitFor();
  assert.equal(requests.filter(([method]) => method === 'POST').length, 0);
  await card.getByLabel('Ваш Telegram ID').fill('123456');
  await card.getByRole('button', { name: 'Получить команду для Telegram' }).tap();
  await card.getByLabel('Команда для Telegram').waitFor();
  assert.equal(await card.getByLabel('Команда для Telegram').inputValue(), command);
  assert.equal(await card.getByRole('link', { name: 'Открыть бота в Telegram' }).getAttribute('href'), 'https://t.me/SamayaFixtureBot');
  const bounds = await card.boundingBox();
  assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 394, 'Панель не выходит за мобильный экран');
  connected = true;
  items = [];
  await card.getByRole('button', { name: 'Обновить' }).tap();
  await card.getByText('Telegram подключён', { exact: true }).waitFor();
  await card.getByText('Критических остатков нет.', { exact: true }).waitFor();
  assert.equal(await page.locator('#topbarBell').isVisible(), false);
  assert.equal(await card.getByLabel('Команда для Telegram').isVisible(), false);
  assert.equal(await card.getByLabel('Команда для Telegram').inputValue(), '');
  assert.equal(requests.filter(([method]) => method === 'POST').length, 1);
});

test('Другому сотруднику, читателю склада и пациенту уведомления не показываются', async t => {
  for (const key of ['other', 'reader', 'patient']) {
    const paths = [];
    const { page } = await fixture(t, accounts[key], key === 'reader' ? 'inventory' : 'profile', (path, req, route, who) => {
      assert.equal(who, key);
      paths.push(path);
      // Даже несогласованный ответ не должен показать список без assigned.
      return route.fulfill({ json: { ...unassigned, items: [item] } });
    });
    if (key !== 'patient') await page.waitForFunction(() => document.getElementById('apiLog').textContent.includes('/low-stock/mine'));
    assert.equal(await page.locator('#topbarBell').isVisible(), false);
    assert.equal(await page.locator('#lowStockCabinet').isVisible(), false);
    assert.equal(await page.locator('#inventoryLowStockConfig').isVisible(), false);
    assert.deepEqual(paths, key === 'patient' ? [] : ['mine']);
    await page.close();
  }
});

test('Запоздалые ответы старой сессии не возвращают личные данные и команду', async t => {
  let releaseLink, releaseMine;
  let markMine, markLink;
  const mineStarted = new Promise(resolve => { markMine = resolve; });
  const linkStarted = new Promise(resolve => { markLink = resolve; });
  let count = 0;
  const { page, context } = await fixture(t, accounts.recipient, 'profile', async (path, req, route, who) => {
    if (who === 'other') return route.fulfill({ json: unassigned });
    assert.equal(who, 'recipient');
    if (path === 'link') {
      await new Promise(resolve => { releaseLink = resolve; markLink(); });
      return route.fulfill({ json: { command } });
    }
    if (count++) await new Promise(resolve => { releaseMine = resolve; markMine(); });
    return route.fulfill({ json: mine });
  });
  await page.getByLabel('Ваш Telegram ID').fill('123456');
  await page.getByRole('button', { name: 'Получить команду для Telegram' }).click({ timeout: 3000 });
  await linkStarted;
  await page.getByRole('button', { name: 'Обновить' }).click();
  await mineStarted;
  try {
    const tab = await context.newPage();
    await tab.goto(`${origin}/session-writer`);
    await tab.evaluate(writeSession, { account: accounts.other, generation: 'session-two' });
    await page.locator('#lowStockCabinet').waitFor({ state: 'hidden' });
    const responses = Promise.all(['mine', 'link'].map(path => page.waitForResponse(r => r.url().endsWith(path) && r.request().headers().authorization === `Bearer ${accounts.recipient.token}`)));
    releaseMine();
    releaseLink();
    await responses;
    await page.waitForFunction(() => {
      const log = document.getElementById('apiLog').textContent;
      return log.includes('/low-stock/link') && log.split('/low-stock/mine').length >= 4;
    });
    assert.equal(await page.locator('#lowStockCabinet').isVisible(), false);
    assert.equal(await page.locator('#topbarBell').isVisible(), false);
    assert.equal(await page.getByLabel('Команда для Telegram').isVisible(), false);
    assert.equal(await page.getByLabel('Команда для Telegram').inputValue(), '');
    assert.equal(await page.getByText(item.product_name, { exact: true }).count(), 0);
  } finally { releaseLink?.(); releaseMine?.(); }
});

test('Открытая форма не отправляет PUT после повторного входа даже без события storage', async t => {
  const writes = [];
  const { page, context } = await fixture(t, accounts.manager, 'inventory', (path, req, route, who) => {
    assert.equal(who, 'manager');
    if (path === 'mine') return route.fulfill({ json: unassigned });
    assert.equal(path, 'config');
    if (req.method() === 'PUT') writes.push(req.postDataJSON());
    return route.fulfill({ json: { user_id: writes.at(-1)?.user_id ?? null, assignment_id: writes.length ? fixtureVersion(writes.length) : null,
      employee_options: people, telegram_connected: false } });
  }, { suppressSessionEvents: true });
  const select = page.getByLabel('Ответственный сотрудник');
  const save = page.locator('#inventoryLowStockConfig').getByRole('button', { name: 'Сохранить' });
  await select.selectOption(recipient);
  const tab = await context.newPage();
  await tab.goto(`${origin}/session-writer`);
  await tab.evaluate(writeSession, { account: accounts.manager, generation: 'same-user-new-session' });
  assert.equal(await select.inputValue(), recipient);
  await save.click();
  await select.selectOption(other);
  await save.click();
  await page.getByText('Настройка сохранена.', { exact: true }).waitFor();
  assert.deepEqual(writes, [{ user_id: other, expected_assignment_id: null }]);
});

test('Telegram без имени бота: inline-ошибка и команда при повторе', async t => {
  let attempts = 0;
  const { page } = await fixture(t, accounts.recipient, 'profile', (path, req, route, who) => {
    assert.equal(who, 'recipient');
    if (path === 'mine') return route.fulfill({ json: { ...mine, items: [] } });
    assert.equal(path, 'link');
    assert.equal(req.method(), 'POST');
    return ++attempts === 1
      ? route.fulfill({ status: 409, json: { code: 'TELEGRAM_UNAVAILABLE' } })
      : route.fulfill({ json: { command } });
  });
  const issue = page.getByRole('button', { name: 'Получить команду для Telegram' });
  await page.getByLabel('Ваш Telegram ID').fill('123456');
  await issue.click();
  const error = page.getByText('Бот для склада недоступен. Обратитесь к администратору.', { exact: true });
  await error.waitFor();
  await issue.click();
  const field = page.getByLabel('Команда для Telegram');
  await field.waitFor();
  assert.equal(await field.inputValue(), command);
  assert.equal(await error.isVisible(), false);
  assert.equal(await page.getByRole('link', { name: 'Открыть бота в Telegram' }).isVisible(), false);
});
