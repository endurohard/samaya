import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { SignJWT } from 'jose';
const { query, notify } = vi.hoisted(() => ({ query: vi.fn(), notify: vi.fn() }));
vi.mock('../db', () => ({ pool: { query, connect: async () => ({ query, release() {} }) } }));
vi.mock('../notify', () => ({ notifyMasterNewBooking: notify }));
import { app } from '../index';
const company = '00000000-0000-4000-8000-000000000001';
const master = '00000000-0000-4000-8000-000000000002';
const service = '00000000-0000-4000-8000-000000000003';
const otherService = '00000000-0000-4000-8000-000000000004';
const user = '00000000-0000-4000-8000-000000000005';
let server: Server, url: string;
const clock = new Date('2026-12-09T15:30:00Z').getTime();
beforeAll(async () => {
  await new Promise<void>(resolve => { server = app.listen(0, '127.0.0.1', resolve); });
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/bookings`;
});
afterAll(() => { server.close(); vi.restoreAllMocks(); });
beforeEach(() => {
  vi.spyOn(Date, 'now').mockReturnValue(clock);
  query.mockReset(); notify.mockReset();
  query.mockImplementation(async (sql: string, values: any[] = []) => {
    if (sql.includes('company_profile')) return { rows: [{ timezone: 'Europe/Moscow' }] };
    if (sql.includes('master_schedules')) return { rows: [{ start_time: '10:00:00', end_time: '20:00:00', city: 'Москва', is_day_off: false }] };
    if (sql.includes('salons.services')) return { rows: [service, otherService].map(id => ({ id, name: id, price: 1000, duration_minutes: 60 })) };
    if (sql.includes('salons.masters')) return { rows: [{ id: master }] };
    if (sql.includes('INSERT INTO bookings.bookings')) return { rows: [{ id: user, starts_at: values[5], ends_at: values[6] }] };
    return { rows: [] };
  });
});
async function token(role = 'admin', permissions: Record<string, boolean> = { 'bookings.view': true, 'bookings.add': true }, extra: Record<string, any> = {}, secret = process.env.JWT_SECRET!) {
  return new SignJWT({ sub: user, company_id: company, role, permissions, type: 'access', ...extra })
    .setProtectedHeader({ alg: 'HS256' }).setExpirationTime(extra.exp ?? new Date('2099-01-01')).sign(new TextEncoder().encode(secret));
}
async function call(path: string, jwt?: string, body?: any, method = body ? 'POST' : 'GET') {
  const r = await fetch(url + path, { method, headers: { 'Content-Type': 'application/json', ...(jwt ? { Authorization: `Bearer ${jwt}` } : {}) }, body: body && JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
}
const params = () => '?' + new URLSearchParams({ company_id: company, master_id: master, date: '2026-12-09', service_ids: `${service},${otherService}`, city: 'Москва' });
const payload = () => ({ master_id: master, client_id: company, service_ids: [service, otherService], starts_at: '2026-12-09T08:00:00Z', city: 'Москва' });
const grant = { 'bookings.view': true, 'bookings.add': true, 'bookings.backdate': true };
describe('production mount: отдельный protected staff slots', () => {
  it.each(['owner', 'admin', 'master'])('%s с правом видит 11–13 в Москве при часах 18:30', async role => {
    const r = await call('/staff-slots' + params(), await token(role, grant));
    expect(r.status).toBe(200);
    expect(r.body.items).toContainEqual({ starts_at: '2026-12-09T08:00:00.000Z', ends_at: '2026-12-09T10:00:00.000Z' });
  });
  it.each(['admin', 'master'])('%s без нового бита видит только будущее', async role => {
    const r = await call('/staff-slots' + params(), await token(role));
    expect(r.status).toBe(200); expect(r.body.items).toEqual([]);
  });
  it('публичные slots не доверяют ни Bearer owner, ни query-флагам', async () => {
    const r = await call('/slots' + params() + '&includePast=true&role=owner', await token('owner', grant));
    expect(r.status).toBe(200); expect(r.body.items).toEqual([]);
  });
  it('foreign company отклоняется до запросов в БД', async () => {
    const r = await call('/staff-slots' + params().replace(company, user), await token('owner', grant));
    expect(r.status).toBe(403); expect(query).not.toHaveBeenCalled();
  });
  it.each(['none', 'expired', 'refresh', 'forged'])('%s не проходит authenticate', async kind => {
    const jwt = kind === 'none' ? undefined : await token('owner', grant, kind === 'expired' ? { exp: 1 } : kind === 'refresh' ? { type: 'refresh' } : {}, kind === 'forged' ? 'wrong_secret_000000000000000000000000000' : process.env.JWT_SECRET!);
    const r = await call('/staff-slots' + params(), jwt);
    expect(r.status).toBe(401); expect(query).not.toHaveBeenCalled();
  });
  it.each(['client', 'unknown'])('%s с подложенными claims прав не расширяет staff-role', async role => {
    expect((await call('/staff-slots' + params(), await token(role, grant))).status).toBe(403);
  });
});
describe('private POST: past требует add + backdate, не ослабляет PATCH', () => {
  it.each(['owner', 'admin', 'master'])('%s с правом создаёт past, без автоуведомления', async role => {
    const r = await call('/', await token(role, grant), payload());
    expect(r.status).toBe(201);
    expect(query.mock.calls.some(([sql]) => sql.includes('INSERT INTO bookings.bookings'))).toBe(true);
    await new Promise(resolve => setImmediate(resolve)); expect(notify).not.toHaveBeenCalled();
  });
  it.each(['admin', 'master'])('%s без backdate запрещён без DB writes', async role => {
    const r = await call('/', await token(role), { ...payload(), allowPast: true, permissions: grant, role: 'owner' });
    expect(r.status).toBe(403); expect(r.body.code).toBe('BACKDATE_PERMISSION_REQUIRED');
    expect(query).not.toHaveBeenCalled();
  });
  it('backdate без add, даже с edit, не даёт create', async () => {
    const r = await call('/', await token('admin', { 'bookings.edit': true, 'bookings.backdate': true }), payload());
    expect(r.status).toBe(403); expect(query).not.toHaveBeenCalled();
  });
  it.each(['client', 'unknown'])('%s с backdate/add не получает create', async role => {
    expect((await call('/', await token(role, grant), payload())).status).toBe(403);
    expect(query).not.toHaveBeenCalled();
  });
  it('future create остаётся обычным без backdate', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(new Date('2026-12-09T06:00:00Z').getTime());
    expect((await call('/', await token('admin'), payload())).status).toBe(201);
    await new Promise(resolve => setImmediate(resolve)); expect(notify).toHaveBeenCalledOnce();
  });
  it('public create с owner Bearer и флагами всё равно возвращает PAST_TIME', async () => {
    const r = await call('/public/create', await token('owner', grant), { ...payload(), company_id: company,
      client_phone: '+79990009991', client_name: 'Локальный тест', pd_consent: true, allowPast: true, includePast: true });
    expect(r.status).toBe(400); expect(r.body.code).toBe('PAST_TIME');
    expect(query.mock.calls.some(([sql]) => /^\s*(INSERT|UPDATE|DELETE)\b/.test(sql))).toBe(false);
  });
});
