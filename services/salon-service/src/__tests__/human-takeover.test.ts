import { beforeEach, describe, expect, it, vi } from 'vitest';
const { query } = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock('../db', () => ({ pool: { query } }));
import { humanTakeoverReason } from '../ai/human-takeover';

const companyId = 'company-current';
const threadId = 'thread-current';
let settings: any;
let thread: any;
let messages: any;
beforeEach(() => {
  settings = { company_id: companyId, channel: 'instagram', test_mode: true, test_users: ['tester.one'] };
  thread = { company_id: companyId, thread_id: threadId, username: 'tester.one' };
  messages = { human: true, answered: true, answered_instant: false };
  query.mockReset();
  query.mockImplementation(async (sql: string) => {
    if (sql.includes('instagram.messages')) return { rows: [messages] };
    if (sql.includes('ai.channel_settings')) return { rows: settings ? [settings] : [] };
    if (sql.includes('instagram.threads')) return { rows: thread ? [thread] : [] };
    throw new Error('Неожиданный SQL');
  });
});

describe('humanTakeoverReason: согласованное исключение для обкатки', () => {
  it('текущий тестовый аккаунт в обкатке не блокируется сообщением сотрудника', async () => {
    expect(await humanTakeoverReason(companyId, threadId)).toBeNull();
  });

  it.each([['tester.one', 'tester.one'], ['  @TESTER.One  ', 'tester.one'], ['tester.one', '  @Tester.ONE  ']])(
    'нормализует точное совпадение DB-ника %s со списком %s', async (username, listed) => {
      thread.username = username;
      settings.test_users = [listed];
      expect(await humanTakeoverReason(companyId, threadId)).toBeNull();
    },
  );
  it.each([
    ['OFF', { test_mode: false }], ['строковый bool', { test_mode: 'true' }],
    ['числовой bool', { test_mode: 1 }], ['нет bool', { test_mode: undefined }],
    ['пустой список', { test_users: [] }], ['вне списка', { test_users: ['other.user'] }],
    ['префикс', { test_users: ['tester'] }], ['суффикс', { test_users: ['tester.one.more'] }],
    ['строка-список', { test_users: 'tester.one' }], ['null-список', { test_users: null }],
    ['объект-список', { test_users: {} }], ['элемент-число', { test_users: ['tester.one', 42] }],
    ['пустой элемент', { test_users: ['tester.one', ''] }],
    ['повреждённый элемент', { test_users: ['tester.one', '@@bad'] }],
    ['чужие настройки', { company_id: 'foreign' }], ['нет ownership', { company_id: undefined }],
    ['чужой канал', { channel: 'whatsapp' }],
  ])('%s сохраняет обычные 12 часов', async (_label, patch) => {
    Object.assign(settings, patch);
    expect(await humanTakeoverReason(companyId, threadId)).toMatch(/администратор.*12 ч/);
  });
  it.each([null, {}, { company_id: 'foreign', thread_id: threadId, username: 'tester.one' },
    { company_id: companyId, thread_id: 'foreign', username: 'tester.one' }])(
    'отсутствующий/чужой DB-thread: %s', async value => {
      thread = value;
      expect(await humanTakeoverReason(companyId, threadId)).toMatch(/администратор/);
    },
  );
  it.each([null, '', '  @  ', '@@tester.one', 'tester.one/path', 'test er.one', '.', 'tester..one', '.tester.one', 'tester.one.', 42, {}, 'x'.repeat(31)])(
    'повреждённый DB-ник: %s', async username => {
      thread.username = username;
      expect(await humanTakeoverReason(companyId, threadId)).toMatch(/администратор/);
    },
  );
  it.each(['.', 'tester..one', '.tester.one', 'tester.one.'])(
    'совпавший, но повреждённый ник %s не даёт исключение', async username => {
      thread.username = username;
      settings.test_users = [username];
      expect(await humanTakeoverReason(companyId, threadId)).toMatch(/администратор/);
    },
  );
  it('нет настроек — обычная проверка с переданным окном', async () => {
    settings = null;
    expect(await humanTakeoverReason(companyId, threadId, 6)).toMatch(/6 ч/);
  });
  it.each(['ai.channel_settings', 'instagram.threads'])('ошибка чтения %s не даёт исключение', async table => {
    const normal = query.getMockImplementation()!;
    query.mockImplementation(async (sql: string, ...args: any[]) => {
      if (sql.includes(table)) throw new Error('DB unavailable');
      return normal(sql, ...args);
    });
    expect(await humanTakeoverReason(companyId, threadId)).toMatch(/администратор/);
  });
  it('ошибка основной human-check остаётся ошибкой для fail-closed вызывающего кода', async () => {
    query.mockRejectedValue(new Error('messages unavailable'));
    await expect(humanTakeoverReason(companyId, threadId)).rejects.toThrow('messages unavailable');
  });
  it('перечитывает текущий whitelist и режим без кеша', async () => {
    expect(await humanTakeoverReason(companyId, threadId)).toBeNull();
    settings.test_users = ['new.tester'];
    expect(await humanTakeoverReason(companyId, threadId)).toMatch(/администратор/);
    thread.username = 'new.tester';
    expect(await humanTakeoverReason(companyId, threadId)).toBeNull();
    settings.test_mode = false;
    expect(await humanTakeoverReason(companyId, threadId)).toMatch(/администратор/);
  });
  it('оба DB lookup ограничены текущими company/channel/thread', async () => {
    await humanTakeoverReason(companyId, threadId);
    const policy = query.mock.calls.find(([sql]) => sql.includes('ai.channel_settings'))!;
    expect(policy[0]).toMatch(/WHERE company_id = \$1 AND channel = \$2/);
    expect(policy[1]).toEqual([companyId, 'instagram']);
    const recipient = query.mock.calls.find(([sql]) => sql.includes('instagram.threads'))!;
    expect(recipient[0]).toMatch(/WHERE company_id = \$1 AND thread_id = \$2/);
    expect(recipient[1]).toEqual([companyId, threadId]);
    expect(query.mock.calls[0][1]).toEqual([companyId, threadId, 12, 'Ассистент']);
  });
  it('не отменяет stop после мгновенного автоответа Instagram', async () => {
    messages = { human: true, answered: true, answered_instant: true };
    expect(await humanTakeoverReason(companyId, threadId)).toMatch(/уже ответили/);
  });
  it('не отменяет неизвестный источник уже данного ответа', async () => {
    messages = { human: false, answered: true };
    expect(await humanTakeoverReason(companyId, threadId)).toMatch(/уже ответили/);
  });
  it('не вводит новый запрет в отсутствие human/answered', async () => {
    messages = { human: false, answered: false };
    settings = null;
    expect(await humanTakeoverReason(companyId, threadId)).toBeNull();
  });
});
