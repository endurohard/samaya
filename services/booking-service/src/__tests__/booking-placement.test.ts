import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
const { query, release, notify } = vi.hoisted(() => ({ query: vi.fn(), release: vi.fn(), notify: vi.fn() }));
vi.mock('../db', () => ({ pool: { query, connect: async () => ({ query, release }) } }));
vi.mock('../notify', () => ({ notifyMasterNewBooking: notify }));
vi.mock('../audit', () => ({ logBookingChange: vi.fn(), diffFields: () => ({}) }));
vi.mock('../middleware', async (original) => ({
  ...await original<typeof import('../middleware')>(),
  authenticate: (req: any, _res: any, next: any) => {
    req.auth = { company_id: '00000000-0000-4000-8000-000000000001', role: 'admin', sub: '00000000-0000-4000-8000-000000000004', permissions: { 'bookings.add': true } }; next();
  },
}));
import bookings from '../routes/bookings';
import { errorHandler } from '../middleware';
const company = '00000000-0000-4000-8000-000000000001';
const master = '00000000-0000-4000-8000-000000000002';
const service = '00000000-0000-4000-8000-000000000003';
const id = '00000000-0000-4000-8000-000000000005';
let current: Record<string, any>;
let shift: Record<string, any> | null;
let server: Server;
let url: string;
beforeAll(async () => {
  const app = express(); app.use(express.json()); app.use('/bookings', bookings); app.use(errorHandler);
  await new Promise<void>((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => { server.close(); });
beforeEach(() => {
  query.mockReset(); notify.mockReset();
  current = { id, company_id: company, master_id: master, client_id: company, city: 'Москва', status: 'confirmed',
    starts_at: '2099-01-05T06:00:00Z', ends_at: '2099-01-05T07:30:00Z', total_price: 1000, discount_pct: 0, discount_amount: 0, bonus_spend: 0, bonus_accrual: 0 };
  shift = { start_time: '09:00:00', end_time: '10:00:00', is_day_off: false };
  query.mockImplementation(async (sql: string, values: any[] = []) => {
    if (sql.includes('salons.services')) return { rows: [{ id: service, name: 'Услуга', price: 1000, duration_minutes: 90 }] };
    if (sql.includes('master_schedules')) return { rows: shift ? [shift] : [] };
    if (sql.includes('company_profile')) return { rows: [{ timezone: 'Europe/Moscow' }] };
    if (sql.includes('salons.masters')) return { rows: [{ id: master }] };
    if (sql.includes('FROM bookings.booking_services')) return { rows: [{ service_id: service, service_name: 'Услуга', price: 1000, duration_minutes: 90 }] };
    if (sql.includes('FROM bookings.bookings') && sql.includes('FOR UPDATE')) return { rows: [{ ...current }] };
    if (sql.includes('UPDATE bookings.bookings') && sql.includes('RETURNING')) return { rows: [{ ...current }] };
    if (sql.includes('INSERT INTO bookings.bookings')) return { rows: [{ ...current }] };
    return { rows: [], rowCount: 1 };
  });
});
async function request(method: string, body: unknown, suffix = `/${id}`) {
  const response = await fetch(`${url}/bookings${suffix}`, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: response.status, body: await response.json() };
}
describe('возврат на баланс', () => {
  it('нельзя обойти возврат, вернув оплаченную запись в confirmed', async () => {
    current.status = 'completed';
    const response = await request('PATCH', { status: 'confirmed' });
    expect(response.status).toBe(409); expect(response.body.code).toBe('PAID_STATUS_LOCKED');
  });
  it('не корректирует молча начисленные бонусы', async () => {
    current.status = 'completed'; current.bonus_accrual = 20;
    const response = await request('PATCH', { discount_amount: 200, refund_to_balance: true });
    expect(response.status).toBe(409); expect(response.body.code).toBe('PAID_ADJUSTMENT_UNSUPPORTED');
  });
  it('при снижении оплаченной суммы возвращает только переплату и требует явный режим', async () => {
    current.status = 'completed';
    const base = query.getMockImplementation()!;
    query.mockImplementation(async (sql: string, values: any[] = []) => {
      if (sql.includes('FROM bookings.booking_payments')) return { rows: [{ method: 'card', amount: 1000 }] };
      if (sql.includes('SUM(amount)') && sql.includes('balance_operations')) return { rows: [{ refunded: 0 }] };
      return base(sql, values);
    });
    const response = await request('PATCH', { discount_amount: 200, refund_to_balance: true });
    expect(response.status).toBe(200);
    expect(response.body.refunded_to_balance).toBe(200);
    expect(query.mock.calls.find(([sql]) => sql.includes('SET balance = balance +'))?.[1][0]).toBe(200);
  });
  it('без режима снижение оплаченной суммы отклоняется', async () => {
    current.status = 'completed';
    const response = await request('PATCH', { discount_amount: 200 });
    expect(response.status).toBe(409); expect(response.body.code).toBe('PAID_NEEDS_REFUND');
  });
  it('явный refund_to_balance отменяет продажу и зачисляет всю денежную оплату без кассового расхода', async () => {
    current.status = 'completed';
    const base = query.getMockImplementation()!;
    query.mockImplementation(async (sql: string, values: any[] = []) => {
      if (sql.includes('FROM bookings.booking_payments')) return { rows: [{ method: 'cash', amount: 600 }, { method: 'balance', amount: 400 }] };
      if (sql.includes('SUM(amount)') && sql.includes('balance_operations')) return { rows: [{ refunded: 0 }] };
      return base(sql, values);
    });
    const response = await request('POST', { refund_to_balance: true }, `/${id}/cancel`);
    expect(response.status).toBe(200);
    const credit = query.mock.calls.find(([sql]) => sql.includes('SET balance = balance +'));
    expect(credit?.[1][0]).toBe(1000);
    expect(query.mock.calls.some(([sql]) => sql.includes('DELETE FROM bookings.booking_payments'))).toBe(false);
    expect(query.mock.calls.some(([sql]) => sql === 'COMMIT')).toBe(true);
  });
});
describe('размещение записи', () => {
  it('перенос на нерабочий день отклоняется', async () => {
    shift = null;
    const response = await request('PATCH', { starts_at: '2099-01-06T06:00:00Z', city: 'Каспийск' });
    expect(response.status).toBe(400); expect(response.body.code).toBe('OUTSIDE_SCHEDULE');
  });
  it('при переносе восстанавливает полную длительность из снимка услуг', async () => {
    current.ends_at = '2099-01-05T07:00:00Z';
    const response = await request('PATCH', { starts_at: current.starts_at });
    expect(response.status).toBe(400); expect(response.body.code).toBe('OUTSIDE_SCHEDULE');
  });
  it('неизменённая оплаченная запись допускает правку заметки без проверки прошлого времени', async () => {
    current.status = 'completed'; current.starts_at = '2020-01-05T06:00:00Z'; current.ends_at = '2020-01-05T07:30:00Z';
    const response = await request('PATCH', { notes: 'Уточнение' });
    expect(response.status).toBe(200);
    expect(query.mock.calls.some(([sql]) => sql.includes('master_schedules'))).toBe(false);
  });
  it('администратор не может создать 90 минут в часовой смене', async () => {
    const response = await request('POST', { master_id: master, client_id: company, service_ids: [service], starts_at: current.starts_at, city: 'Каспийск' }, '');
    expect(response.status).toBe(400); expect(response.body.code).toBe('OUTSIDE_SCHEDULE');
    expect(query.mock.calls.some(([sql]) => sql.includes('INSERT INTO bookings.bookings'))).toBe(false);
  });
});
