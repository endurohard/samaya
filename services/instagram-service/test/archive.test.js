import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

process.env.DEFAULT_COMPANY_ID = 'fixture';
const { parseWebhook } = await import('../src/graph.js');
const { pool } = await import('../src/store.js');
const { handleMessages } = await import('../src/webhook.js');
const key = (prefix, mid) => prefix + ':' + createHash('sha256').update(`fixture:${mid}`).digest('hex');
const event = (mid, timestamp, echo = false) => ({
  sender: { id: '123' }, recipient: { id: '456' }, timestamp,
  message: { mid, is_echo: echo, attachments: [{ type: 'image' }] },
});

test('Graph import и архивный webhook используют один ig_id даже для пустых вложений', async t => {
  const ids = [];
  t.mock.method(pool, 'query', async (sql, params) => {
    if (sql.includes('INSERT INTO instagram.messages')) {
      ids.push(params[0]);
      assert.equal(params[6], 'media');
    }
    return { rows: [{ username: 'fixture' }], rowCount: 1 };
  });
  const at = Date.now() - 600_000;
  const batch = parseWebhook({ entry: [{ messaging: [event('one', at)],
    changes: [{ field: 'messages', value: event('two', at, true) }] }] });
  const stats = await handleMessages(batch);
  assert.deepEqual(ids, [key('dm', 'one'), key('echo', 'two')]);
  assert.equal(stats.saved, 2);
  assert.equal(stats.queued, 0);
});

test('архив и повтор после Graph не меняют новое превью и непрочитанные', {
  skip: process.env.IG_ARCHIVE_PG !== '1',
}, async t => {
  const { default: pg } = await import('pg');
  const db = new pg.Client({ host: process.cwd(), port: 54839, database: 'ig_archive_test' });
  await db.connect();
  t.after(() => db.end());
  t.mock.method(pool, 'query', db.query.bind(db));
  await db.query(`BEGIN;
    CREATE SCHEMA instagram;
    CREATE TABLE instagram.threads(thread_id text primary key, company_id text, client_id text,
      username text, full_name text, avatar_url text, unread int NOT NULL DEFAULT 0, last_at timestamptz, last_body text, updated_at timestamptz);
    CREATE TABLE instagram.messages(ig_id text primary key, company_id text, thread_id text, client_id text,
      from_me boolean, body text, msg_type text, sent_at timestamptz, media_path text, media_name text,
      media_mime text, media_size int, author_name text);`);
  const { upsertThread, saveMessages } = await import('../src/store.js');
  const now = new Date();
  await upsertThread({ thread_id: '123', username: 'test', unread: 0, last_at: now, last_body: 'new' });
  const preview = async () => (await db.query('SELECT last_at,last_body,unread FROM instagram.threads')).rows[0];
  const original = await preview();
  const old = new Date(+now - 600_000);
  const item = { threadId: '123', mid: 'a', text: 'old', at: old, fromMe: false };
  assert.equal((await handleMessages([item])).saved, 1);
  assert.deepEqual(await preview(), original);
  await db.query('INSERT INTO instagram.messages(ig_id) VALUES ($1)', [key('dm', 'import')]);
  const repeat = await handleMessages([{ ...item, mid: 'import', at: new Date(+now + 1) }]);
  assert.equal(repeat.saved, 0);
  assert.equal(repeat.queued, 0);
  assert.deepEqual(await preview(), original);
  assert.equal((await handleMessages([{ ...item, mid: 'b' }])).saved, 1);
  for (const body of ['reply', '']) {
    await saveMessages('123', [{ from_me: true, body, has_media: !body, stamp: now.toISOString() }]);
    const echo = { ...item, fromMe: true, mid: 'echo-' + body, at: now, text: body, type: body ? 'text' : 'image' };
    assert.equal((await handleMessages([echo])).saved, 0);
    assert.equal((await handleMessages([echo], +now + 600_000)).saved, 0);
  }
  // Первая доставка с задержкой, затем другой MID с тем же содержимым.
  for (const text of ['delayed', '']) {
    const at = new Date(old);
    at.setUTCSeconds(59, 0);
    const stamp = new Date(+at + (text ? 2000 : 0)).toISOString();
    await saveMessages('123', [{ from_me: true, body: text, has_media: !text, stamp }]);
    const echo = { ...item, at, fromMe: true, text, type: text ? 'text' : 'image', mid: 'late-' + text };
    assert.equal((await handleMessages([echo])).saved, 0);
    assert.equal((await handleMessages([{ ...echo, mid: 'other-' + text }])).saved, 1);
    assert.equal((await handleMessages([echo])).saved, 0);
    const ids = [key('echo', echo.mid), key('echo', 'other-' + text)];
    assert.equal((await db.query('SELECT ig_id FROM instagram.messages WHERE ig_id = ANY($1)', [ids])).rowCount, 2);
  }
  const { persistScenarioPart } = await import('../src/scenario-delivery.js');
  const scenario = { ...item, fromMe: true, mid: 'scenario-mid', at: now, text: 'scenario reply', type: 'text' };
  await persistScenarioPart('123', scenario, scenario.mid);
  const scenarioIds = async () => (await db.query(
    'SELECT ig_id FROM instagram.messages WHERE body = $1 ORDER BY ig_id', [scenario.text])).rows;
  assert.equal((await handleMessages([scenario], +now + 600_000)).saved, 0);
  assert.deepEqual(await scenarioIds(), [{ ig_id: scenario.mid }]);
  // Повтор не должен присвоить MID соседней локальной отправке с тем же текстом.
  await saveMessages('123', [{ from_me: true, body: scenario.text, stamp: old.toISOString() }]);
  const before = await scenarioIds();
  assert.equal(before.length, 2);
  await handleMessages([{ ...scenario, at: old }]);
  assert.deepEqual(await scenarioIds(), before);
  // Эхо может опередить запись ответа отправителем.
  const later = new Date(+now + 90_000);
  await handleMessages([{ ...item, fromMe: true, mid: 'first', at: later, text: '' }]);
  const sent = await saveMessages('123', [{ from_me: true, body: '', has_media: true, stamp: later.toISOString() }]);
  assert.equal(sent.saved, 0);
  await db.query('ROLLBACK');
});

test('нет времени или оно некорректно: история без автоматизации и без плавающего ключа', async t => {
  const ids = [];
  t.mock.method(pool, 'query', async (sql, params) => {
    if (sql.includes('INSERT INTO instagram.messages')) ids.push(params[0]);
    return { rows: [{ username: 'fixture' }], rowCount: 1 };
  });
  const batch = parseWebhook({ entry: [{ messaging: [event(null, null), event(null, 'bad')] }] });
  assert.ok(batch.every(item => item.missingTimestamp && Number.isFinite(+item.at)));
  batch[1].at = new Date(+batch[0].at + 600_000);
  const stats = await handleMessages(batch);
  assert.equal(stats.queued, 0);
  assert.equal(stats.drafts, 0);
  assert.equal(ids.length, 2);
  assert.equal(ids[0], ids[1]);
});
