import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createHash, createHmac } from 'node:crypto';
import { jwtVerify } from 'jose';

const mocks = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock('../db', () => ({ pool: { query: mocks.query } }));
const company = '11111111-1111-4111-8111-111111111111';
let updates: any[];
let requests: { url: string; init: RequestInit }[];
let mapping: any;
let target: any;
let sendStatus = 200;
let sendError = false;
let disableDuringDownload = false;
const binary = Buffer.from([0, 255, 17, 128, 42]);
const message = () => ({ message_id: 50, chat: { id: -100123 }, from: { id: 12345, is_bot: false },
  is_topic_message: true, message_thread_id: 42, reply_to_message: { message_id: 10 }, text: 'Здравствуйте 👋' });

beforeEach(() => {
  vi.resetModules(); vi.useFakeTimers();
  process.env.DEFAULT_COMPANY_ID = company;
  updates = [{ update_id: 3, message: message() }]; requests = [];
  mapping = { company_id: company, channel: 'instagram', thread_key: 'outside-whitelist', who: null };
  target = { chat_id: '-100123', thread_id: 42, token: 'fixture-only-token' };
  sendStatus = 200; sendError = false; disableDuringDownload = false;
  mocks.query.mockReset();
  mocks.query.mockImplementation(async (sql: string, args: any[]) => {
    if (sql.includes('SELECT token')) return { rows: [{ token: 'fixture-only-token' }] };
    if (sql.includes('SELECT offset_id')) return { rows: [] };
    if (sql.includes('FROM ai.telegram_outbox')) {
      // Эмулируем SQL scope: старая выборка без company действительно возвращает чужую строку.
      const scoped = /company_id\s*=\s*\$\d/.test(sql);
      return { rows: mapping && (!scoped || args.includes(mapping.company_id)) ? [mapping] : [] };
    }
    if (sql.includes('FROM ai.telegram_targets')) {
      expect(sql).toContain('t.enabled'); expect(args).toEqual([company, mapping.channel]);
      return { rows: target ? [target] : [] };
    }
    return { rows: [] };
  });
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    requests.push({ url: String(url), init });
    if (String(url).includes('/getUpdates')) return new Response(JSON.stringify({ ok: true, result: updates }));
    if (String(url).includes('/getFile')) return new Response(JSON.stringify({ ok: true, result: { file_path: 'fixture.jpg' } }));
    if (String(url).includes('/file/bot')) {
      if (disableDuringDownload) target = null;
      return new Response(binary);
    }
    if (String(url).includes('/api/instagram/')) {
      if (sendError) throw new Error('https://api.telegram.org/botfixture-only-token/getFile');
      return new Response(JSON.stringify({ error: 'secret-response fixture-only-token', title: 'Шаблон', sent: 1 }), { status: sendStatus });
    }
    return new Response(JSON.stringify({ ok: true }));
  }));
  vi.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
async function poll() {
  const { startTelegramPolling } = await import('../ai/telegram-replies');
  startTelegramPolling(); await vi.advanceTimersByTimeAsync(5000);
}
const outgoing = () => requests.filter(r => r.url.includes('/api/instagram/'));
async function verify(req: { url: string; init: RequestInit }, actor = 'telegram:12345') {
  const proof = (req.init.headers as Record<string, string>)['X-Instagram-Manual-Proof'];
  expect(proof).toBeTypeOf('string');
  const key = new TextEncoder().encode(process.env.JWT_SECRET!);
  const { payload, protectedHeader } = await jwtVerify(proof, key, {
    issuer: 'samaya-salon-telegram', audience: 'samaya-instagram-manual', algorithms: ['HS256'],
  });
  expect(protectedHeader.alg).toBe('HS256');
  expect(payload).toMatchObject({ sub: actor, company_id: company, target_id: 'outside-whitelist',
    operation: new URL(req.url).pathname, tg_chat_id: '-100123', tg_message_id: 50,
    content_sha256: createHash('sha256').update(req.init.body as string).digest('hex') });
  expect(payload.exp! - payload.iat!).toBe(60);
  expect(payload.jti).toMatch(/^[a-f0-9-]{36}$/);
  await expect(jwtVerify(proof, new TextEncoder().encode('wrong-secret'))).rejects.toThrow();
  return payload;
}
it.each([
  ['bot', (m: any) => { m.from.is_bot = true; }],
  ['anonymous', (m: any) => { delete m.from; }],
  ['sender_chat', (m: any) => { m.sender_chat = { id: -100123 }; }],
  ['string actor', (m: any) => { m.from.id = '12345'; }],
  ['unsafe actor', (m: any) => { m.from.id = Number.MAX_SAFE_INTEGER + 1; }],
  ['foreign group', (m: any) => { m.chat.id = -100456; }],
  ['foreign topic', (m: any) => { m.message_thread_id = 43; }],
  ['foreign tenant', () => { mapping.company_id = '22222222-2222-4222-8222-222222222222'; }],
  ['disabled target', () => { target = null; }],
  ['missing mapping', () => { mapping = null; }],
])('не подписывает и не отправляет: %s', async (_label, mutate) => {
  mutate(updates[0].message); await poll(); expect(outgoing()).toHaveLength(0);
  expect(requests.some(r => r.url.includes('/setMessageReaction'))).toBe(false);
});
it('подписывает точные JSON-байты ручного ответа из настроенной группы', async () => {
  await poll(); expect(outgoing()).toHaveLength(1); await verify(outgoing()[0]);
  expect(JSON.parse(outgoing()[0].init.body as string)).toEqual({ thread_id: 'outside-whitelist', message: message().text });
});
it('подписывает сырые media bytes и caption отдельно с разными jti', async () => {
  delete updates[0].message.text;
  updates[0].message.photo = [{ file_id: 'photo-small' }, { file_id: 'photo-big' }];
  updates[0].message.caption = ' Подпись 👋 ';
  await poll(); expect(outgoing()).toHaveLength(2);
  const [media, text] = outgoing();
  expect(media.init.body).toEqual(binary);
  expect(new URL(media.url).searchParams.get('thread_id')).toBe('outside-whitelist');
  const a = await verify(media); const b = await verify(text);
  expect(a.jti).not.toBe(b.jti);
  expect(JSON.parse(text.init.body as string).message).toBe('Подпись 👋');
});
it('двухзначный код отправляет shortcut с proof, не обычный текст', async () => {
  updates[0].message.text = ' 12 '; await poll();
  expect(outgoing()).toHaveLength(1); await verify(outgoing()[0]);
  expect(outgoing()[0].url).toContain('/send-shortcut');
  expect(JSON.parse(outgoing()[0].init.body as string).code).toBe('12');
});
it.each(['text', 'shortcut'])('WA %s не зависит от proof/target/JWT_SECRET', async kind => {
  mapping.channel = 'whatsapp'; target = null; delete process.env.JWT_SECRET;
  updates[0].message.text = kind === 'shortcut' ? '12' : 'Ответ';
  try {
    await poll();
    const wa = requests.filter(r => r.url.includes('/api/whatsapp/'));
    expect(wa).toHaveLength(1);
    expect(wa[0].init.headers).not.toHaveProperty('X-Instagram-Manual-Proof');
    expect(JSON.parse(wa[0].init.body as string).phone).toBe('outside-whitelist');
  } finally { process.env.JWT_SECRET = 'unit_test_secret_minimum_32_characters_long_xxxx'; }
});
it.each(['text', 'shortcut', 'media'])('ошибка %s не даёт 👍 и не печатает секрет/URL', async kind => {
  updates[0].message.text = kind === 'shortcut' ? '12' : 'Ответ';
  if (kind === 'media') updates[0].message.photo = [{ file_id: 'photo' }];
  sendStatus = 403; await poll();
  expect(requests.some(r => r.url.includes('/setMessageReaction'))).toBe(false);
  const notes = requests.filter(r => r.url.includes('/sendMessage')).map(r => r.init.body).join('');
  expect(notes).not.toContain('fixture-only-token');
  expect(JSON.stringify(vi.mocked(console.log).mock.calls)).not.toContain('fixture-only-token');
});
it('transport exception не раскрывает URL с токеном', async () => {
  sendError = true; await poll();
  expect(JSON.stringify(vi.mocked(console.log).mock.calls)).not.toContain('fixture-only-token');
  const notes = requests.filter(r => r.url.includes('/sendMessage')).map(r => r.init.body).join('');
  expect(notes).not.toContain('fixture-only-token');
});
it('JWT wire проверяется независимым HMAC; изменение payload ломает подпись', async () => {
  await poll(); const req = outgoing()[0];
  const proof = (req.init.headers as Record<string, string>)['X-Instagram-Manual-Proof'];
  const [header, encoded, signature] = proof.split('.');
  expect(signature).toBe(createHmac('sha256', process.env.JWT_SECRET!).update(`${header}.${encoded}`).digest('base64url'));
  const changed = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(encoded, 'base64url').toString()), target_id: 'other-target' })).toString('base64url');
  await expect(jwtVerify(`${header}.${changed}.${signature}`, new TextEncoder().encode(process.env.JWT_SECRET!))).rejects.toThrow();
  const { payload } = await jwtVerify(proof, new TextEncoder().encode(process.env.JWT_SECRET!));
  const changedBody = JSON.stringify({ ...JSON.parse(req.init.body as string), thread_id: 'other-target' });
  expect(payload.content_sha256).not.toBe(createHash('sha256').update(changedBody).digest('hex'));
  const changedText = JSON.stringify({ ...JSON.parse(req.init.body as string), message: 'Подмена' });
  expect(payload.content_sha256).not.toBe(createHash('sha256').update(changedText).digest('hex'));
  await expect(jwtVerify(proof, new TextEncoder().encode(process.env.JWT_SECRET!), {
    currentDate: new Date((payload.exp! + 1) * 1000),
  })).rejects.toThrow();
});
it('поля target/actor/company из сообщения не подменяют SQL mapping и Telegram from', async () => {
  Object.assign(updates[0].message, { thread_id: 'forged-target', actor_id: 999, company_id: 'forged-company', manual: true });
  await poll(); expect(outgoing()).toHaveLength(1); await verify(outgoing()[0]);
  const query = mocks.query.mock.calls.find(([sql]) => sql.includes('FROM ai.telegram_outbox'))!;
  expect(query[1]).toEqual([company, '-100123', 10]);
  expect(query[0]).toMatch(/company_id = \$1::uuid AND chat_id = \$2 AND message_id = \$3/);
});
it.each(['outbox', 'targets'])('ошибка SQL %s не разрешает подпись/доставку', async table => {
  const impl = mocks.query.getMockImplementation()!;
  mocks.query.mockImplementation(async (sql: string, args: any[]) => {
    if (sql.includes(`FROM ai.telegram_${table}`)) throw new Error('fixture SQL unavailable');
    return impl(sql, args);
  });
  await poll(); expect(outgoing()).toHaveLength(0);
});
it('клиентское входящее без реплая не получает подпись', async () => {
  delete updates[0].message.reply_to_message;
  await poll(); expect(outgoing()).toHaveLength(0);
});
it('группа без темы работает только при точном отсутствии темы', async () => {
  target.thread_id = null; delete updates[0].message.message_thread_id;
  delete updates[0].message.is_topic_message;
  await poll(); expect(outgoing()).toHaveLength(1); await verify(outgoing()[0]);
});
it('отсутствие JWT_SECRET закрывает IG, не даёт ложного успеха', async () => {
  delete process.env.JWT_SECRET;
  try {
    await poll(); expect(outgoing()).toHaveLength(0);
    expect(requests.some(r => r.url.includes('/setMessageReaction'))).toBe(false);
  } finally { process.env.JWT_SECRET = 'unit_test_secret_minimum_32_characters_long_xxxx'; }
});
it('перепроверяет текущую группу перед подписью после загрузки Telegram media', async () => {
  updates[0].message.photo = [{ file_id: 'photo' }];
  disableDuringDownload = true;
  await poll(); expect(outgoing()).toHaveLength(0);
  expect(requests.some(r => r.url.includes('/setMessageReaction'))).toBe(false);
});
