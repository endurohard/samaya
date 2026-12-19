// Ответ на пачку сообщений: один вызов ассистента на всё, что клиент
// написал подряд, вступление только вместе с отправленным ответом и
// подпись «Ассистент» на всём, что отправил бот.
//
// Запуск: node --test --experimental-test-module-mocks test/webhook-batch.test.js
// (флаг нужен для mock.module; в npm test он уже указан).
import { test, mock, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
process.env.DEFAULT_COMPANY_ID = 'policy-fixture';

process.env.INSTAGRAM_AUTOREPLY = 'true';
process.env.INSTAGRAM_REPLY_DELAY_MS = '30';
process.env.INSTAGRAM_REPLY_JITTER_MS = '0';

const calls = { send: [], parts: [], mark: [], draft: [], saved: [] };
let saveCounter = 0;
let policy = { testMode: false, testUsers: [] };
let username = 'client';
const notices = [];

mock.module('../src/store.js', {
  namedExports: {
    upsertThread: async () => null,
    // Каждое входящее новое — иначе сработала бы защита от повторной доставки.
    saveMessages: async (threadId, items) => { calls.saved.push(items); saveCounter++; return { saved: 1 }; },
    saveDraft: async (...a) => { calls.draft.push(a); },
    clearDraft: async () => {},
    findClientByPhone: async () => null,
    linkThreadToClient: async () => {},
    threadHasName: async () => true,
    threadUsername: async () => username,
    pool: { query: async sql => {
    if (sql.includes('ai.reply_is_unsafe')) return { rows: [] };
    if (sql.includes('ai.channel_settings')) {
      if (policy instanceof Error) throw policy;
      return { rows: [{ test_mode: policy.testMode, test_users: policy.testUsers }] };
    }
    if (username instanceof Error) throw username;
    return { rows: [{ username }] };
  } },
  channelSettings: async () => { if (policy instanceof Error) throw policy; return policy; },
    markBot: async (threadId, body) => { calls.mark.push(body); return 1; },
  },
});
mock.module('../src/graph.js', {
  namedExports: {
    sendMessage: async (threadId, text) => { calls.send.push(text); return { ok: true }; },
    fetchProfile: async () => null,
  },
});
mock.module('../src/parts.js', {
  namedExports: {
    sendParts: async (threadId, parts) => { calls.parts.push(parts);
      if (globalThis.__partsFail) return { ok: false, sent: 0, error: 'Meta 500' };
      return { ok: true, sent: parts.length }; },
  },
});

let assistant = async () => ({ ok: true, action: 'sent', topic: 't', reply: 'Ответ', reply_parts: [] });
const asked = [];
globalThis.fetch = async (url, init) => {
  if (String(url).endsWith('/ai/reply')) {
    const body = JSON.parse(init.body);
    asked.push(body.text);
    return { ok: true, json: async () => assistant(body) };
  }
  notices.push(String(url));
  return { ok: true, json: async () => ({}), text: async () => '' };
};

const { handleMessages } = await import('../src/webhook.js');

const sleep = ms => new Promise(r => setTimeout(r, ms));
const msg = (text, threadId = 't1') => ({ threadId, fromMe: false, text, type: 'text', at: new Date() });
// Ожидание с запасом: пауза очереди 30 мс плюс асинхронная обработка.
const settle = () => sleep(120);

beforeEach(() => {
  for (const k of Object.keys(calls)) calls[k].length = 0;
  asked.length = 0;
  notices.length = 0;
  policy = { testMode: false, testUsers: [] };
  username = 'client';
  assistant = async () => ({ ok: true, action: 'sent', topic: 't', reply: 'Ответ', reply_parts: [] });
});

test('сообщения подряд дают один вопрос ассистенту и один ответ', async () => {
  await handleMessages([msg('Москва')]);
  await sleep(10);
  await handleMessages([msg('65')]);
  await settle();
  assert.deepEqual(asked, ['Москва\n65']);
  assert.deepEqual(calls.send, ['Ответ']);
  assert.deepEqual(calls.mark, ['Ответ']);
});

test('запрещённая цена из очереди не отправляет даже вступление и не попадает в черновики', async () => {
  for (const action of ['sent', 'draft']) {
    assistant = async () => ({ ok: true, action, topic: 'price_chin', reply: '{цена:chin}',
      reply_parts: [{ type: 'text', text: 'Вступление' }] });
    await handleMessages([msg('цена')]);
    await settle();
  }
  assert.deepEqual(calls.send, []);
  assert.deepEqual(calls.parts, []);
  assert.deepEqual(calls.draft, []);
});

test('черновик ничего не отправляет клиенту, даже если пришли части', async () => {
  assistant = async () => ({ ok: true, action: 'draft', reply: 'Черновик',
    reply_parts: [{ type: 'text', text: 'Описание' }] });
  await handleMessages([msg('внутренняя поверхность бедра')]);
  await settle();
  assert.equal(calls.send.length, 0);
  assert.equal(calls.parts.length, 0);
  assert.deepEqual(calls.draft.map(a => a[1]), ['Черновик']);
});

test('вступление уходит перед ответом, и его тексты подписаны как бот', async () => {
  assistant = async () => ({ ok: true, action: 'sent', topic: 'liposakciya_ruk', reply: 'Какой город?',
    intro_key: 'legs_intro',
    reply_parts: [{ type: 'image', asset: 'legs-zones-front' }, { type: 'text', text: 'Описание методики' }] });
  await handleMessages([msg('круговая липосакция ног')]);
  await sleep(4000);
  assert.equal(calls.parts.length, 1);
  assert.deepEqual(calls.send, ['Какой город?']);
  assert.deepEqual(calls.mark, ['Описание методики', 'Какой город?']);
});

test('разные диалоги отвечают каждый на своё', async () => {
  await handleMessages([msg('Здравствуйте', 'a'), msg('Цена?', 'b')]);
  await settle();
  assert.deepEqual(asked.sort(), ['Здравствуйте', 'Цена?']);
});

test('шаблон с фото уходит частями, а текст ответа не дублируется', async () => {
  const parts = [{ type: 'text', text: 'Вот результаты' }, { type: 'image', asset: 'tpl-1' }];
  assistant = async () => ({ ok: true, action: 'sent', topic: 'results', reply: 'Вот результаты',
    reply_parts: parts, reply_in_parts: true, intro_key: null });
  await handleMessages([msg('покажите', 't9')]);
  // После частей старый код ждал 1,5–3,5 с и слал текст ещё раз — ждём дольше.
  await sleep(4000);
  assert.deepEqual(calls.parts, [parts]);
  assert.deepEqual(calls.send, []);
  assert.deepEqual(calls.mark, ['Вот результаты']);
  assert.deepEqual(calls.draft, []);
});

test('шаблон с фото не ушёл — черновик, а не тишина', async () => {
  const parts = [{ type: 'image', asset: 'tpl-1' }, { type: 'text', text: 'Подпись' }];
  assistant = async () => ({ ok: true, action: 'sent', topic: 'results', reply: 'Подпись',
    reply_parts: parts, reply_in_parts: true, intro_key: null });
  globalThis.__partsFail = true;
  await handleMessages([msg('покажите', 't10')]);
  await settle();
  globalThis.__partsFail = false;
  assert.deepEqual(calls.send, []);
  assert.equal(calls.draft.length, 1);
  assert.equal(calls.draft[0][1], 'Подпись');
});

test('включение обкатки во время ожидания очереди запрещает готовый ответ', async () => {
  await handleMessages([msg('цена', 'flip-queue')]);
  policy = { testMode: true, testUsers: ['other'] };
  await settle();
  assert.deepEqual(calls.send, []);
  assert.deepEqual(calls.mark, []);
  assert.deepEqual(notices, []);
});

test('изменение списка во время LLM запрещает готовый ответ', async () => {
  policy = { testMode: true, testUsers: ['client'] };
  assistant = async () => {
    policy = { testMode: true, testUsers: [] };
    return { ok: true, action: 'sent', reply: 'Ответ' };
  };
  await handleMessages([msg('цена', 'flip-llm')]);
  await settle();
  assert.deepEqual(calls.send, []);
  assert.deepEqual(calls.mark, []);
  assert.deepEqual(notices, []);
});

test('обкатка сравнивает точные ники после trim, @ и регистра', async () => {
  policy = { testMode: true, testUsers: ['  @CLIENT  '] };
  username = ' @Client ';
  await handleMessages([msg('цена', 'normalized')]);
  await settle();
  assert.deepEqual(calls.send, ['Ответ']);
});
for (const [label, change] of [
  ['включение обкатки во время LLM', () => { policy = { testMode: true, testUsers: [] }; }],
  ['ошибка БД policy перед отправкой', () => { policy = new Error('fixture DB down'); }],
  ['неизвестный ник перед отправкой', () => { policy = { testMode: true, testUsers: ['client'] }; username = null; }],
  ['ник удалён из списка перед отправкой', () => { policy = { testMode: true, testUsers: ['other'] }; }],
]) test(label + ': нет отправки и ложной недоставки', async () => {
  assistant = async () => {
    change();
    return { ok: true, action: 'sent', reply: 'Ответ' };
  };
  await handleMessages([msg('цена', label)]);
  await settle();
  assert.deepEqual(calls.send, []); assert.deepEqual(calls.mark, []);
  assert.deepEqual(notices, []); assert.deepEqual(calls.draft, []);
});

test('архив: задержка более пяти минут или нет времени — только история', async () => {
  const received = Date.now();
  const old = await handleMessages([{ ...msg('архив'), mid: 'a', missingTimestamp: true }], received);
  const media = await handleMessages([{ ...msg(''), mid: 'b', type: 'image', mediaUrl: 'fixture',
    at: new Date(received - 300_001) }], received);
  await settle();
  assert.deepEqual([old.saved, media.saved, old.queued, media.queued, media.drafts], [1, 1, 0, 0, 0]);
  assert.deepEqual([asked, notices, calls.send, calls.parts, calls.draft], [[], [], [], [], []]);
  assert.equal(calls.saved.length, 2);
  await handleMessages([{ ...msg('свежее'), at: new Date(received - 300_000) }], received);
  await settle();
  assert.deepEqual(asked, ['свежее']);
});
