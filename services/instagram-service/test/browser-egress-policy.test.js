// Реальные Monitor, InstagramManager, очередь и store; вместо сети — БД и page.
import { test, mock, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

process.env.DEFAULT_COMPANY_ID = 'browser-policy-fixture';
process.env.INSTAGRAM_TEST_MODE = 'false';
process.env.INSTAGRAM_ALLOWLIST = '';
// Конструктору достаточно существующего каталога, профиль браузера не создаём.
process.env.INSTAGRAM_SESSION_DIR = fileURLToPath(new URL('.', import.meta.url));

let policy, db, page, ig, monitor, onType, onGoto, onPolicyRead;
class MockPool {
  async query(sql, params) {
    if (sql.includes('FROM ai.channel_settings')) {
      db.policyReads++;
      await onPolicyRead();
      if (policy instanceof Error) throw policy;
      return { rows: [{ test_mode: policy.testMode, test_users: policy.testUsers }] };
    }
    if (sql.includes('SELECT username FROM instagram.threads')) {
      return { rows: [{ username: 'Client' }] };
    }
    if (sql.includes('FROM instagram.messages')) return { rows: [] };
    if (sql.includes('SET ai_draft = NULL')) { db.clears++; db.draft = null; }
    else if (sql.includes('SET ai_draft = $2')) { db.saves++; db.draft = params[1]; }
    else throw new Error(`Неожиданный SQL фикстуры: ${sql}`);
    return { rows: [], rowCount: 1 };
  }
}
mock.module('pg', { defaultExport: { Pool: MockPool } });
mock.module('../src/assistant.js', { namedExports: {
  prepareReply: async () => ({ ok: true, autosend: true, safe: true, draft: 'fixture' }),
} });
const { Monitor } = await import('../src/monitor.js');
const { default: manager } = await import('../src/instagram.js');

beforeEach(() => {
  policy = { testMode: false, testUsers: [] };
  db = { policyReads: 0, clears: 0, saves: 0, draft: 'старый черновик' };
  onType = async () => {}; onGoto = async () => {}; onPolicyRead = async () => {};
  let url = 'https://www.instagram.com/direct/t/123/';
  page = {
    enters: 0, typed: '', composer: '', sent: [], selected: false, cleanupFails: false,
    confirmations: 0, gotos: 0, clicks: 0, cookieWrites: 0, history: [], silentCleanupFailure: false,
    screenshot: async () => 'READ_ONLY_PNG',
    setCookie: async () => { page.cookieWrites++; page.history.push('cookies'); },
    mouse: { click: async () => {
      page.clicks++; page.history.push('mouse.click');
      page.sent.push(page.composer); page.composer = '';
    } },
    url: () => url,
    goto: async next => { page.gotos++; page.history.push('goto'); await onGoto(); url = next; },
    waitForSelector: async () => {},
    $: async () => ({
      click: async () => {},
      evaluate: async fn => {
        const editor = {
          tagName: 'TEXTAREA', isConnected: true, focus() {},
          get value() { return page.composer; },
          select() { page.selected = true; },
        };
        return fn(editor);
      },
    }),
    keyboard: {
      type: async ch => { page.history.push('keyboard.type'); page.typed += ch; page.composer += ch; await onType(); },
      press: async key => {
        page.history.push(`keyboard.${key}`);
        if (key === 'Backspace') {
          if (page.cleanupFails) throw new Error('fixture cleanup failed');
          if (page.selected && !page.silentCleanupFailure) page.composer = '';
          page.selected = false;
          return;
        }
        assert.equal(key, 'Enter'); page.enters++;
        page.sent.push(page.composer); page.composer = '';
      },
    },
    evaluate: async (_fn, arg) => {
      if (typeof arg === 'string') { page.confirmations++; return true; }
      return { username: 'Client', items: [] };
    },
  };
  // Не запускаем Chromium/монитор: используем настоящие методы классов.
  ig = manager;
  ig.isReady = true; ig.page = page; ig.browser = {}; ig._queue = Promise.resolve(); ig._busy = false;
  monitor = new Monitor(ig);
  mock.method(globalThis, 'setTimeout', fn => { queueMicrotask(fn); return 0; });
});
afterEach(() => { mock.restoreAll(); ig.page = null; ig.browser = null; ig.isReady = false; });

async function poisonPage() {
  page.silentCleanupFailure = true;
  assert.deepEqual(await ig.sendToThread('123', 'FORBIDDEN_ASSISTANT', { beforeSend: async () => false }), { ok: false, blocked: true });
  assert.equal(page.composer, 'FORBIDDEN_ASSISTANT');
  assert.deepEqual(page.sent, []);
}

for (const [name, action] of [
  ['live/type Enter', () => ig.typeText('MANUAL_ONLY', true)],
  ['live/type без Enter', () => ig.typeText('MUST_NOT_APPEND')],
  ['live/click send', () => ig.clickAt(10, 20)],
  ['live/goto', () => ig.gotoUrl('https://www.instagram.com/direct/inbox/')],
  ['readThread с навигацией', () => ig.readThread('456')],
  ['importCookies', () => ig.importCookies([{ name: 'sessionid', value: 'offline-fixture' }])],
]) {
  test(`central gate: silent cleanup failure запрещает ${name}`, async () => {
    await poisonPage();
    const history = [...page.history];
    // Повтор/исправление Backspace не должны снимать уже установленный карантин.
    page.silentCleanupFailure = false;
    await assert.rejects(action(), /поле ввода небезопасно/);
    await assert.rejects(action(), /поле ввода небезопасно/);
    assert.deepEqual(page.history, history, 'ни один транспорт не вызван');
    assert.equal(page.composer, 'FORBIDDEN_ASSISTANT');
    assert.deepEqual(page.sent, []);
    assert.equal(ig._busy, false);
    assert.equal(await ig.screenshot(), 'READ_ONLY_PNG');
  });
}

test('central gate: уже ожидающие до poison действия проверяются при исполнении', async () => {
  let entered, release;
  const insideGuard = new Promise(resolve => { entered = resolve; });
  const holdGuard = new Promise(resolve => { release = resolve; });
  page.silentCleanupFailure = true;
  const auto = ig.sendToThread('123', 'FORBIDDEN_ASSISTANT', { beforeSend: async () => {
    entered(); await holdGuard; return false;
  } });
  await insideGuard;
  const pending = [
    ig.typeText('MANUAL_ONLY', true), ig.clickAt(10, 20),
    ig.gotoUrl('https://www.instagram.com/direct/inbox/'), ig.readThread('456'),
  ];
  const outcomes = Promise.allSettled(pending);
  const before = [...page.history];
  release();
  assert.deepEqual(await auto, { ok: false, blocked: true });
  const results = await outcomes;
  assert.deepEqual(page.history, [...before, 'keyboard.Backspace']);
  assert.deepEqual(page.sent, []);
  assert.equal(page.composer, 'FORBIDDEN_ASSISTANT');
  for (const result of results) {
    assert.equal(result.status, 'rejected');
    assert.match(result.reason.message, /поле ввода небезопасно/);
  }
});

test('central gate: ручные транспорты исправной page работают без policy', async () => {
  enableEmptyPolicy();
  await ig.typeText('LIVE_ENTER', true);
  await ig.typeText('LIVE_CLICK');
  await ig.clickAt(10, 20);
  await ig.gotoUrl('https://www.instagram.com/direct/inbox/');
  assert.deepEqual(page.sent, ['LIVE_ENTER', 'LIVE_CLICK']);
  assert.equal(page.gotos, 1);
  assert.equal(db.policyReads, 0);
});

test('central gate: только новый объект page восстанавливает управление', async () => {
  await poisonPage();
  const quarantined = page;
  page = { ...quarantined, composer: '', typed: '', sent: [], history: [] };
  ig.page = page;
  await ig.typeText('NEW_ENTER', true);
  await ig.typeText('NEW_CLICK');
  await ig.clickAt(10, 20);
  await ig.gotoUrl('https://www.instagram.com/direct/inbox/');
  assert.deepEqual(page.sent, ['NEW_ENTER', 'NEW_CLICK']);
  page = quarantined; ig.page = page;
  await assert.rejects(ig.typeText('OLD_PAGE', true), /поле ввода небезопасно/);
  assert.deepEqual(page.sent, []);
});

function enableEmptyPolicy() { policy = { testMode: true, testUsers: [] }; }
function assertBlockedMonitor() {
  assert.equal(page.enters, 0, 'политика должна остановить настоящий keyboard.press(Enter)');
  assert.equal(page.composer, '', 'запрещённый набор убран из браузера, но не из БД');
  assert.deepEqual(page.sent, []);
  assert.equal(page.confirmations, 0, 'заблокированное не подтверждаем как отправленное');
  assert.equal(db.clears, 0, 'черновик не очищается как доставленный');
  assert.equal(monitor.stats.autosent, 0);
  assert.equal(db.draft, 'fixture', 'ответ остаётся черновиком');
  assert.equal(db.saves, 1);
  assert.equal(db.policyReads, 2, 'политику перечитываем у самого Enter');
}

test('browser egress: OFF → ON с пустым списком во время typing блокирует Enter', async () => {
  onType = async () => { enableEmptyPolicy(); };
  await monitor._maybeReply('123');
  assert.equal(page.typed, 'fixture', 'тест должен дойти до реального набора текста');
  assertBlockedMonitor();
});

test('browser egress: OFF → ON при ожидании настоящей очереди блокирует Enter', async () => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const occupied = ig._enqueue(() => gate);
  const reply = monitor._maybeReply('123');
  try {
    await new Promise(setImmediate);
    assert.equal(db.policyReads, 1, 'ранний допуск уже получен');
    assert.equal(ig._busy, true);
    assert.equal(page.typed, '', 'отправка ещё ждёт за занятой очередью');
    enableEmptyPolicy();
  } finally { release(); }
  await occupied;
  await reply;
  assertBlockedMonitor();
});

test('browser egress: OFF → ON во время навигации блокирует Enter', async () => {
  onGoto = async () => { enableEmptyPolicy(); };
  await monitor._maybeReply('456');
  assert.equal(page.gotos, 1);
  assert.equal(page.url(), 'https://www.instagram.com/direct/t/456/');
  assertBlockedMonitor();
});

test('browser egress: OFF доставляет через настоящую очередь и очищает черновик', async () => {
  await monitor._maybeReply('123');
  assert.equal(db.policyReads, 2);
  assert.equal(page.enters, 1);
  assert.equal(page.confirmations, 1);
  assert.equal(db.clears, 1);
  assert.equal(db.draft, null);
  assert.equal(db.saves, 0);
  assert.equal(monitor.stats.autosent, 1);
});

test('browser egress: ON с разрешённым нормализованным ником доставляет', async () => {
  policy = { testMode: true, testUsers: [' @CLIENT '] };
  await monitor._maybeReply('123');
  assert.equal(db.policyReads, 2);
  assert.equal(page.enters, 1);
  assert.equal(page.confirmations, 1);
  assert.equal(db.clears, 1);
  assert.equal(monitor.stats.autosent, 1);
});

test('browser egress: недоступная БД при typing не разрешает Enter', async () => {
  onType = async () => { policy = new Error('fixture DB down'); };
  await monitor._maybeReply('123');
  assertBlockedMonitor();
});

test('browser egress: отказ optional beforeSend возвращает blocked, не успех', async () => {
  let checks = 0;
  const result = await ig.sendToThread('123', 'fixture', { beforeSend: async () => {
    checks++;
    assert.equal(page.typed, 'fixture', 'допуск запрашивается после typing');
    assert.equal(page.enters, 0);
    return false;
  } });
  assert.deepEqual(result, { ok: false, blocked: true });
  assert.equal(checks, 1);
  assert.equal(page.enters, 0);
  assert.equal(page.confirmations, 0);
});

test('browser egress: ручная отправка без callback не зависит от обкатки', async () => {
  enableEmptyPolicy();
  const result = await ig.sendToThread('123', '  ручной\nответ  ');
  assert.deepEqual(result, { ok: true, thread_id: '123', confirmed: true, text: 'ручной ответ' });
  assert.equal(page.typed, 'ручной ответ');
  assert.equal(page.enters, 1);
  assert.equal(db.policyReads, 0);
  assert.equal(db.clears, 0);
  assert.equal(monitor.stats.autosent, 0);
});

test('composer: blocked auto → manual → allowed auto не переносит запрещённый текст', async () => {
  const blocked = await ig.sendToThread('123', 'FORBIDDEN_ASSISTANT', { beforeSend: async () => false });
  const manual = await ig.sendToThread('123', 'MANUAL_ONLY');
  assert.deepEqual(blocked, { ok: false, blocked: true });
  assert.equal(manual.text, 'MANUAL_ONLY');
  assert.deepEqual(page.sent, ['MANUAL_ONLY'], 'Enter должен отправить только ручной текст');
  assert.equal(page.composer, '');
  await ig.sendToThread('123', 'ALLOWED_AUTO', { beforeSend: async () => true });
  assert.deepEqual(page.sent, ['MANUAL_ONLY', 'ALLOWED_AUTO']);
  assert.equal(page.typed, 'FORBIDDEN_ASSISTANTMANUAL_ONLYALLOWED_AUTO', 'история typing не стирается cleanup');
});

test('composer: автоотправка не трогает существующий ручной черновик', async () => {
  page.composer = 'MANUAL_DRAFT';
  const result = await ig.sendToThread('123', 'AUTO', { beforeSend: async () => true });
  assert.deepEqual(result, { ok: false, blocked: true });
  assert.equal(page.composer, 'MANUAL_DRAFT');
  assert.equal(page.typed, '');
  assert.deepEqual(page.sent, []);
  await ig.sendToThread('123', '_CONTINUED');
  assert.deepEqual(page.sent, ['MANUAL_DRAFT_CONTINUED'], 'ручной путь сохраняет прежний контракт');
});

test('composer: cleanup failure закрывает последующие manual и auto даже после навигации', async () => {
  page.cleanupFails = true;
  assert.deepEqual(await ig.sendToThread('123', 'FORBIDDEN_ASSISTANT', { beforeSend: async () => false }), { ok: false, blocked: true });
  page.cleanupFails = false;
  for (const opts of [{}, { beforeSend: async () => true }]) {
    await assert.rejects(ig.sendToThread('456', 'NEXT', opts), /поле ввода/);
  }
  assert.equal(page.typed, 'FORBIDDEN_ASSISTANT');
  assert.equal(page.enters, 0);
  assert.equal(page.gotos, 0);
});

test('composer: исключение guard очищает собственный набор под очередью', async () => {
  const auto = ig.sendToThread('123', 'FORBIDDEN_ASSISTANT', { beforeSend: async () => { throw new Error('guard down'); } });
  const manual = ig.sendToThread('123', 'MANUAL_ONLY');
  await assert.rejects(auto, /guard down/);
  await manual;
  assert.deepEqual(page.sent, ['MANUAL_ONLY']);
});

test('composer: частичный typing с ошибкой не доступен следующему send', async () => {
  onType = async () => { throw new Error('typing down'); };
  await assert.rejects(ig.sendToThread('123', 'FORBIDDEN_ASSISTANT', { beforeSend: async () => true }), /typing down/);
  assert.equal(page.composer, '');
  onType = async () => {};
  await ig.sendToThread('123', 'MANUAL_ONLY');
  assert.deepEqual(page.sent, ['MANUAL_ONLY']);
});

test('composer: непустой editor оставляет DB-черновик и не считается autosent', async () => {
  page.composer = 'MANUAL_DRAFT';
  await monitor._maybeReply('123');
  assert.equal(page.composer, 'MANUAL_DRAFT');
  assert.equal(page.typed, '');
  assert.equal(page.enters, 0);
  assert.equal(db.draft, 'fixture');
  assert.equal(db.saves, 1);
  assert.equal(db.clears, 0);
  assert.equal(monitor.stats.autosent, 0);
});

test('composer: cleanup failure при policy block всё равно сохраняет DB-черновик', async () => {
  page.cleanupFails = true;
  onType = async () => { enableEmptyPolicy(); };
  await monitor._maybeReply('123');
  assert.equal(db.draft, 'fixture');
  assert.equal(db.saves, 1);
  assert.equal(db.clears, 0);
  assert.equal(monitor.stats.autosent, 0);
  await assert.rejects(ig.sendToThread('123', 'MANUAL_ONLY'), /поле ввода/);
  assert.equal(page.enters, 0);
});
