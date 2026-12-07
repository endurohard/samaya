// Подменена только граница БД: lookup не должен создавать диалог до допуска отправки.
import { test, mock, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';

const originalCompany = process.env.DEFAULT_COMPANY_ID;
const ownCompany = '00000000-0000-0000-0000-000000000001';
const foreignCompany = '00000000-0000-0000-0000-000000000002';
let records, queries, writes;
const unexpectedWrite = async () => { writes++; throw new Error('lookup attempted a write'); };
mock.module('../src/store.js', { namedExports: {
  pool: { query: async (sql, params) => {
    queries.push({ sql, params });
    assert.match(sql, /^\s*SELECT\s+client_id\s+FROM\s+instagram\.threads\b/i);
    assert.doesNotMatch(sql, /\b(INSERT|UPDATE|DELETE|MERGE)\b/i);
    assert.match(sql, /WHERE\s+company_id\s*=\s*\$1\s+AND\s+thread_id\s*=\s*\$2/i);
    return { rows: records.filter(row => row.company_id === params[0] && row.thread_id === params[1]) };
  } },
  upsertThread: unexpectedWrite,
  saveOutgoingMedia: unexpectedWrite, saveMessages: unexpectedWrite,
  cachedAttachment: unexpectedWrite, rememberAttachment: unexpectedWrite, forgetAttachment: unexpectedWrite,
} });
mock.module('../src/graph.js', { namedExports: {
  sendMessage: unexpectedWrite, sendMediaMessage: unexpectedWrite, uploadAttachment: unexpectedWrite,
} });
const { threadClientId } = await import('../src/parts.js');
beforeEach(() => {
  process.env.DEFAULT_COMPANY_ID = ownCompany;
  queries = []; writes = 0;
  records = [
    { company_id: ownCompany, thread_id: 'existing', client_id: 'linked-client' },
    { company_id: ownCompany, thread_id: 'unlinked', client_id: null },
    { company_id: foreignCompany, thread_id: 'foreign', client_id: 'foreign-client' },
    { company_id: foreignCompany, thread_id: 'existing', client_id: 'wrong-client' },
  ];
});
afterEach(() => {
  assert.equal(writes, 0);
  if (originalCompany === undefined) delete process.env.DEFAULT_COMPANY_ID;
  else process.env.DEFAULT_COMPANY_ID = originalCompany;
});

for (const [label, thread, expected] of [
  ['существующая привязка только своей компании', 'existing', 'linked-client'],
  ['диалог без привязки', 'unlinked', null],
  ['отсутствующий диалог не создаётся', 'missing', null],
  ['диалог чужой компании не доступен', 'foreign', null],
]) test('read-only threadClientId: ' + label, async () => {
  const before = structuredClone(records);
  assert.equal(await threadClientId(thread), expected);
  assert.equal(queries.length, 1);
  assert.deepEqual(queries[0].params, [ownCompany, thread]);
  assert.deepEqual(records, before);
});

test('read-only threadClientId: без company запросов нет', async () => {
  delete process.env.DEFAULT_COMPANY_ID;
  assert.equal(await threadClientId('existing'), null);
  assert.deepEqual(queries, []);
});
