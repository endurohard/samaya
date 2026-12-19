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
    if (sql.startsWith('SELECT true AS blocked WHERE ai.reply_is_unsafe')) return { rows: /овал лица/i.test(params[1]) ? [{blocked:true}] : [] };
    if (sql.includes('FROM ai.channel_settings')) {
      db.policyReads++;
      await onPolicyRead();
      if (policy instanceof Error) throw policy;
      return { rows: [{ test_mode: policy.testMode, test_users: policy.testUsers }] };
    }
    if (sql.includes('FROM instagram.threads')) {
      return { rows: [{ username: params[1] === '123456' ? 'Outside' : 'Client' }] };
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
const { createManualContext } = await import('../src/auto-reply-policy.js');
const manual = id => ({ context: createManualContext({ companyId: process.env.DEFAULT_COMPANY_ID, actorId: 'staff', target: { kind: 'dm', id } }) });
const live = () => ({ context: createManualContext({ companyId: process.env.DEFAULT_COMPANY_ID, actorId: 'staff', target: { kind: 'live', id: 'page' } }) });

test('scenario browser: Graph IGSID permit never authorizes browser thread namespace', async () => {
  process.env.INTERNAL_TOKEN = 'fixture-service';
  policy = {testMode:true,testUsers:[]};
  const checks=[];
  mock.method(globalThis,'fetch',async(_url,opts)=>{
    checks.push(JSON.parse(opts.body)); return {ok:true,json:async()=>({ok:true})};
  });
  const r=await ig.sendToThread('123','approved\ntext',{scenario:{permit:'a'.repeat(64),part_index:0,payload:{type:'text',text:'approved text'}}});
  assert.equal(r.blocked,true);
  assert.deepEqual(page.sent,[]);
  assert.deepEqual(checks,[],'no cross-namespace permit consumption');
  assert.equal(page.composer,'');
});

test('recipient binding: prefix 123456 не является проверенным target 123', async () => {
  policy = { testMode: true, testUsers: ['Client'] };
  page.setUrl('https://www.instagram.com/direct/t/123456/');
  const result = await ig.sendToThread('123', 'ALLOWED_TARGET');
  assert.equal(page.gotos, 1, 'prefix обязан вызвать переход к точному target');
  assert.equal(page.url(), 'https://www.instagram.com/direct/t/123/');
  assert.equal(result.ok, true);
  assert.deepEqual(page.sent, ['ALLOWED_TARGET']);
});

function assertRecipientBlocked() {
  assert.equal(page.enters, 0, 'Enter не должен уходить в непроверенный диалог');
  assert.deepEqual(page.sent, []);
  assert.equal(page.confirmations, 0);
  assert.equal(db.clears, 0);
  assert.equal(monitor.stats.autosent, 0);
  assert.equal(db.draft, 'fixture');
  assert.equal(db.saves, 1);
}

test('recipient binding: redirect после goto не отправляет и сохраняет DB draft', async () => {
  policy = { testMode: true, testUsers: ['Client'] };
  page.setUrl('https://www.instagram.com/direct/inbox/');
  onGoto = async () => 'https://www.instagram.com/direct/t/123456/';
  await monitor._maybeReply('123');
  assertRecipientBlocked();
  assert.equal(page.typed, '', 'redirect проверяется до набора');
});

test('recipient binding: смена URL во время typing не отправляет и очищает свой набор', async () => {
  onType = async () => { page.setUrl('https://www.instagram.com/direct/t/123456/'); };
  await monitor._maybeReply('123');
  assertRecipientBlocked();
  assert.equal(page.composer, '');
});

test('recipient binding: смена URL во время await policy не отправляет', async () => {
  onPolicyRead = async () => {
    if (db.policyReads === 3) {
      await new Promise(setImmediate);
      page.setUrl('https://www.instagram.com/direct/t/123456/');
    }
  };
  await monitor._maybeReply('123');
  assertRecipientBlocked();
  assert.equal(page.composer, '');
});

test('recipient binding: смена this.page непосредственно перед Enter блокирует обе page', async () => {
  const replacement = { ...page, history: [], keyboard: {
    type: async () => { replacement.history.push('type'); },
    press: async key => { replacement.history.push(key); },
  } };
  onPolicyRead = async () => { if (db.policyReads === 3) ig.page = replacement; };
  await monitor._maybeReply('123');
  assertRecipientBlocked();
  assert.equal(page.composer, '');
  assert.deepEqual(replacement.history, [], 'новая page не принадлежит операции');
});

test('recipient binding: manual mismatch сохраняет ручной draft, но закрывает остаток для live', async () => {
  page.composer = 'MANUAL_DRAFT';
  onType = async () => { page.setUrl('https://www.instagram.com/direct/t/123456/'); };
  assert.deepEqual(await ig.sendToThread('123', '_CONTINUED', manual('123')), { ok: false, blocked: true });
  assert.equal(page.enters, 0);
  assert.equal(page.composer, 'MANUAL_DRAFT_CONTINUED', 'чужой ручной draft не удаляем');
  await assert.rejects(ig.typeText('MUST_NOT_SEND', true, live()), /поле ввода небезопасно/);
  assert.deepEqual(page.sent, []);
});

test('recipient binding: смена page при ожидании editor не использует чужую page', async () => {
  const replacement = { ...page, history: [], $: async () => {
    replacement.history.push('$');
    return page.$();
  } };
  page.waitForSelector = async () => { ig.page = replacement; };
  await monitor._maybeReply('123');
  assertRecipientBlocked();
  assert.deepEqual(replacement.history, [], 'editor берём только с захваченной page');
  assert.equal(page.typed, '', 'при потере владения набор не начинается');
});

for (const url of [
  'https://www.instagram.com/direct/t/123456/',
  'https://www.instagram.com/direct/t/123/extra/',
  'https://www.instagram.com/direct/inbox/?next=/direct/t/123/',
  'https://www.instagram.com.attacker.invalid/direct/t/123/',
  'https://attacker.invalid/direct/t/123/',
  'http://www.instagram.com/direct/t/123/',
]) {
  for (const kind of ['auto', 'manual']) {
    test(`recipient binding: ${kind} отвергает redirect ${url}`, async () => {
      page.setUrl('https://www.instagram.com/direct/inbox/');
      onGoto = async () => url;
      const opts = kind === 'manual' ? manual('123') : {};
      assert.deepEqual(await ig.sendToThread('123', 'NO_DELIVERY', opts), { ok: false, blocked: true });
      assert.equal(page.typed, '');
      assert.equal(page.enters, 0);
      assert.equal(page.confirmations, 0);
    });
  }
}
for (const kind of ['auto', 'manual']) {
  test(`recipient binding: ${kind} смена URL в await beforeSend не даёт Enter`, async () => {
    const opts = kind === 'manual' ? manual('123') : {};
    opts.beforeSend = async () => {
      await new Promise(setImmediate);
      page.setUrl('https://www.instagram.com/direct/t/123456/');
      return true;
    };
    assert.deepEqual(await ig.sendToThread('123', 'NO_DELIVERY', opts), { ok: false, blocked: true });
    assert.equal(page.enters, 0);
    assert.equal(page.confirmations, 0);
    assert.deepEqual(page.sent, []);
  });
}
test('recipient binding: mismatch с failed cleanup сохраняет DB draft и poison', async () => {
  page.silentCleanupFailure = true;
  onType = async () => { page.setUrl('https://www.instagram.com/direct/t/123456/'); };
  await monitor._maybeReply('123');
  assertRecipientBlocked();
  assert.equal(page.composer, 'fixture');
  await assert.rejects(ig.typeText('NO_DELIVERY', true, live()), /поле ввода небезопасно/);
  await assert.rejects(ig.clickAt(10, 20, live()), /поле ввода небезопасно/);
  assert.deepEqual(page.sent, []);
});
test('recipient binding: manual prefix навигирует к точному target и отправляет', async () => {
  page.setUrl('https://www.instagram.com/direct/t/123456/');
  assert.equal((await ig.sendToThread('123', 'MANUAL_ONLY', manual('123'))).ok, true);
  assert.equal(page.gotos, 1);
  assert.equal(page.url(), 'https://www.instagram.com/direct/t/123/');
  assert.deepEqual(page.sent, ['MANUAL_ONLY']);
});

test('browser: нет hook и true не освобождают от актуальной политики у Enter', async () => {
  onType = async () => { policy.testMode = true; policy.testUsers = []; };
  assert.equal((await ig.sendToThread('123', 'AUTO_WITHOUT_HOOK')).blocked, true);
  assert.equal(page.enters, 0);
  assert.equal(page.composer, '');
  policy.testMode = false;
  assert.equal((await ig.sendToThread('123', 'AUTO_TRUE', { beforeSend: async () => true })).blocked, true);
  assert.equal(page.enters, 0);
});
test('live: произвольный type/click требует отдельный live capability', async () => {
  for (const opts of [{}, manual('123'), { context: { manual: true } }]) {
    assert.equal((await ig.typeText('AUTO', true, opts)).blocked, true);
    assert.equal((await ig.clickAt(10, 20, opts)).blocked, true);
  }
  assert.deepEqual(page.sent, []);
  assert.equal(page.typed, '');
});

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
    setUrl: next => { url = next; },
    goto: async next => { page.gotos++; page.history.push('goto'); url = (await onGoto(next)) || next; },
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
  ['live/type Enter', () => ig.typeText('MANUAL_ONLY', true, live())],
  ['live/type без Enter', () => ig.typeText('MUST_NOT_APPEND', false, live())],
  ['live/click send', () => ig.clickAt(10, 20, live())],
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
    ig.typeText('MANUAL_ONLY', true, live()), ig.clickAt(10, 20, live()),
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
  await ig.typeText('LIVE_ENTER', true, live());
  await ig.typeText('LIVE_CLICK', false, live());
  await ig.clickAt(10, 20, live());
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
  await ig.typeText('NEW_ENTER', true, live());
  await ig.typeText('NEW_CLICK', false, live());
  await ig.clickAt(10, 20, live());
  await ig.gotoUrl('https://www.instagram.com/direct/inbox/');
  assert.deepEqual(page.sent, ['NEW_ENTER', 'NEW_CLICK']);
  page = quarantined; ig.page = page;
  await assert.rejects(ig.typeText('OLD_PAGE', true, live()), /поле ввода небезопасно/);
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
  assert.equal(db.policyReads, 3);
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
  assert.equal(db.policyReads, 3);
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
  const result = await ig.sendToThread('123', '  ручной\nответ  ', manual('123'));
  assert.deepEqual(result, { ok: true, thread_id: '123', confirmed: true, text: 'ручной ответ' });
  assert.equal(page.typed, 'ручной ответ');
  assert.equal(page.enters, 1);
  assert.equal(db.policyReads, 0);
  assert.equal(db.clears, 0);
  assert.equal(monitor.stats.autosent, 0);
});

test('снятое предложение не отправляется из браузера, включая накопленный ручной текст', async () => {
  page.composer = 'Овал лица';
  assert.equal((await ig.sendToThread('123', ' 150 000 ₽', manual('123'))).blocked, true);
  assert.equal((await ig.typeText(' 150 000 ₽', true, live())).blocked, true);
  assert.equal((await ig.clickAt(10, 20, live())).blocked, true);
  assert.deepEqual(page.sent, []);
});

test('composer: blocked auto → manual → allowed auto не переносит запрещённый текст', async () => {
  const blocked = await ig.sendToThread('123', 'FORBIDDEN_ASSISTANT', { beforeSend: async () => false });
  const manualResult = await ig.sendToThread('123', 'MANUAL_ONLY', manual('123'));
  assert.deepEqual(blocked, { ok: false, blocked: true });
  assert.equal(manualResult.text, 'MANUAL_ONLY');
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
  await ig.sendToThread('123', '_CONTINUED', manual('123'));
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
  const manualResult = ig.sendToThread('123', 'MANUAL_ONLY', manual('123'));
  await assert.rejects(auto, /guard down/);
  await manualResult;
  assert.deepEqual(page.sent, ['MANUAL_ONLY']);
});

test('composer: частичный typing с ошибкой не доступен следующему send', async () => {
  onType = async () => { throw new Error('typing down'); };
  await assert.rejects(ig.sendToThread('123', 'FORBIDDEN_ASSISTANT', { beforeSend: async () => true }), /typing down/);
  assert.equal(page.composer, '');
  onType = async () => {};
  await ig.sendToThread('123', 'MANUAL_ONLY', manual('123'));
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
  await assert.rejects(ig.sendToThread('123', 'MANUAL_ONLY', manual('123')), /поле ввода/);
  assert.equal(page.enters, 0);
});
test('browser: чужой target/tenant capability и supplied username не освобождают авто', async () => {
  enableEmptyPolicy();
  for (const opts of [manual('456'), { context: createManualContext({ companyId: 'foreign', actorId: 'staff', target: { kind: 'dm', id: '123' } }) }, { context: { manual: true }, username: 'Client', beforeSend: async () => true }]) {
    assert.equal((await ig.sendToThread('123', 'DENIED', opts)).blocked, true);
    assert.equal(page.composer, '');
  }
  assert.deepEqual(page.sent, []);
  assert.equal((await ig.sendToThread('123', 'MANUAL_ONLY', manual('123'))).ok, true);
  assert.deepEqual(page.sent, ['MANUAL_ONLY']);
});
test('browser: непустой ручной draft недоступен автоматике без optional hook', async () => {
  page.composer = 'MANUAL_DRAFT';
  assert.equal((await ig.sendToThread('123', 'NO_HOOK_AUTO')).blocked, true);
  assert.equal(page.typed, ''); assert.equal(page.composer, 'MANUAL_DRAFT');
  assert.deepEqual(page.sent, []);
});
