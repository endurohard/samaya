import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
const { query } = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock('../db', () => ({ pool: { query } }));
import slots from '../routes/slots';
import { errorHandler } from '../middleware';
import { assertBookingWithinSchedule } from '../services';
import type { PoolClient } from 'pg';
const company = '00000000-0000-4000-8000-000000000001';
const master = '00000000-0000-4000-8000-000000000002';
const service = '00000000-0000-4000-8000-000000000003';
let server: Server;
let url: string;
beforeAll(async () => {
  const app = express(); app.use('/slots', slots); app.use(errorHandler);
  await new Promise<void>((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => { server.close(); });
beforeEach(() => {
  query.mockReset();
  query.mockImplementation(async (sql: string) => {
    if (sql.includes('salons.services')) return { rows: [{ id: service, duration_minutes: 30 }] };
    if (sql.includes('master_schedules')) return { rows: [{ start_time: '09:00:00', end_time: '10:00:00', is_day_off: false, city: 'Каспийск' }] };
    if (sql.includes('company_profile')) return { rows: [{ timezone: 'Europe/Moscow' }] };
    return { rows: [] };
  });
});
const params = () => new URLSearchParams({ company_id: company, master_id: master, service_ids: service, date: '2099-01-05', city: 'Каспийск' });
describe('свободное время', () => {
  it('не показывает старты в прошлом', async () => {
    const q = params(); q.set('date', '2020-01-05');
    const response = await fetch(`${url}/slots?${q}`);
    expect((await response.json()).items).toEqual([]);
  });
  it('проверяет смену именно в выбранном городе', async () => {
    await assertBookingWithinSchedule({ query } as unknown as PoolClient, company, master,
      new Date('2099-01-05T06:00:00Z'), new Date('2099-01-05T06:30:00Z'), 'Каспийск');
    const call = query.mock.calls.find(([sql]) => sql.includes('master_schedules'))!;
    expect(call[1]).toEqual([company, master, '2099-01-05', 'Каспийск', false]);
  });
  it('учитывает явную длительность: 90 минут не помещаются в час', async () => {
    const q = params(); q.set('duration_overrides', JSON.stringify({ [service]: 90 }));
    const response = await fetch(`${url}/slots?${q}`);
    const body = await response.json();
    expect(body.items).toEqual([]);
    expect(body.meta.total_duration_minutes).toBe(90);
  });
  it('выдаёт старты каждые пять минут и выбирает смену указанного города', async () => {
    const response = await fetch(`${url}/slots?${params()}`);
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.items).toHaveLength(7);
    expect(body.meta.step_minutes).toBe(5);
    expect(body.meta.city).toBe('Каспийск');
    const schedule = query.mock.calls.find(([sql]) => sql.includes('master_schedules'))!;
    expect(schedule[0]).toContain('city = $4');
    expect(schedule[1]).toEqual([company, master, '2099-01-05', 'Каспийск']);
  });
});
