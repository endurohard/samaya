import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import express from 'express';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import type { Server } from 'node:http';
import { Client } from 'pg';
import { SignJWT } from 'jose';
import { authenticate, errorHandler } from '../middleware';
import { config } from '../config';

const socket = process.env.DIALOGS_PG_SOCKET;
const company = '00000000-0000-0000-0000-000000000001';
const other = '00000000-0000-0000-0000-000000000002';
const noIncoming = { incoming_unread: 0, incoming_read: 0, incoming_unknown: 0 };
const period = 'from=2024-02-28&to=2024-03-01';

// Только отдельный initdb -U dialogs_test, pg_ctl -o "-h '' -p 55973 -k $DIALOGS_PG_SOCKET".
describe.skipIf(!socket)('GET /api/salons/ai/control/dialogs', () => {
  let server: Server;
  let db: Client;
  let url: string;
  beforeAll(async () => {
    expect(socket).toMatch(/^\//);
    db = new Client({ host: socket, port: 55973, user: 'dialogs_test', database: 'samaya_dialogs_test' });
    await db.connect();
    expect((await db.query(`SELECT current_database() db, inet_server_addr() addr,
      current_setting('listen_addresses') hosts, current_setting('port') port`)).rows[0])
      .toEqual({ db: 'samaya_dialogs_test', addr: null, hosts: '', port: '55973' });
    await db.query(`BEGIN; SET LOCAL TIME ZONE 'America/New_York';
      CREATE SCHEMA clients; CREATE TABLE clients.clients(id uuid PRIMARY KEY)`);
    await db.query(readFileSync('../../database/migrations/062_instagram_messages.sql', 'utf8'));
    await db.query(readFileSync('../../database/migrations/095_instagram_assistant_unread.sql', 'utf8'));
    await db.query(readFileSync('../../database/migrations/096_instagram_assistant_incoming.sql', 'utf8'));
    vi.doMock('../db', () => ({ pool: db }));
    const app = express();
    app.use('/api/salons/ai/control', authenticate, (await import('../routes/ai-control')).default, errorHandler);
    server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw Error('Нет адреса HTTP');
    url = `http://127.0.0.1:${address.port}/api/salons/ai/control/dialogs?`;
  });
  afterAll(async () => {
    server?.close();
    await db?.end(); // Закрытие соединения откатывает DDL и данные.
  });

  async function get(query = period, role = 'owner', permissions?: Record<string, boolean>) {
    const jwt = await new SignJWT({ company_id: company, sub: company, type: 'access', role, permissions })
      .setProtectedHeader({ alg: 'HS256' }).sign(new TextEncoder().encode(config.JWT_SECRET));
    return fetch(url + query, { headers: { authorization: 'Bearer ' + jwt } });
  }

  it('без авторизации — 401, без ai.view даже с ai.manage — 403', async () => {
    expect((await fetch(url + period)).status).toBe(401);
    expect((await get(period, 'admin', { 'ai.manage': true })).status).toBe(403);
    expect((await get(period, 'master')).status).toBe(403);
  });

  it('проверяет формат, календарь, период и целый номер страницы', async () => {
    for (const query of ['', 'from=2024-01-01', 'to=2024-01-01', 'from=2024-2-01&to=2024-02-02',
      'from=2023-02-29&to=2023-03-01', 'from=0000-01-01&to=0000-01-01',
      'from=2024-01-01&to=2025-01-01', 'from=2024-03-02&to=2024-03-01',
      period + '&to=2024-03-01', ...['0', '-1', '', '1.5', '2e3', '1&page=2', '99999999999999999']
        .map(page => period + '&page=' + page)]) {
      expect((await get(query)).status, query).toBe(400);
    }
  });

  it('ai.view: пустой високосный год — ровно 366 нулевых дней', async () => {
    const response = await get('from=2020-01-01&to=2020-12-31', 'master', { 'ai.view': true });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      from: '2020-01-01', to: '2020-12-31', page: 1, pageSize: 50, users: 0, messages: 0, items: [],
      days: Array.from({ length: 366 }, (_, i) => ({
        ...noIncoming, day: new Date(Date.UTC(2020, 0, i + 1)).toISOString().slice(0, 10), users: 0, messages: 0,
      })),
    });
  });

  it('owner: считает диалоги по Москве, исключает чужие, входящие и ручные сообщения', async () => {
    await db.query(`INSERT INTO instagram.threads(company_id,thread_id,username,full_name) VALUES
      ('${company}','a','anna','Анна'), ('${company}','b',NULL,NULL), ('${other}','c','foreign',NULL);
      INSERT INTO instagram.messages(company_id,thread_id,ig_id,sent_at,body,msg_type,from_me,author_name,author_id) VALUES
      ('${company}','a','mid1','2024-02-27 21:00Z','Старт','text',true,'Ассистент',NULL),
      ('${company}','a','mid2','2024-02-28 20:59Z','','media',true,'Ассистент',NULL),
      ('${company}','a','mid3','2024-02-29 21:00Z','Повтор','text',true,'Ассистент',NULL),
      ('${company}','b','mid4','2024-03-01 20:59:59.999999Z','Конец','text',true,'Ассистент',NULL),
      ('${company}','a','early','2024-02-27 20:59:59.999999Z','','text',true,'Ассистент',NULL),
      ('${company}','a','late','2024-03-01 21:00Z','','text',true,'Ассистент',NULL),
      ('${company}','a','staff','2024-02-29 10:00Z','','text',true,'Ассистент',gen_random_uuid()),
      ('${company}','a','manual','2024-02-29 10:00Z','','text',true,'Анна',NULL),
      ('${company}','a','incoming','2024-02-29 10:00Z','','text',false,'Ассистент',NULL),
      ('${other}','c','foreign','2024-02-29 10:00Z','','text',true,'Ассистент',NULL),
      ('${company}','c','wrong','2024-02-29 10:00Z','','text',true,'Ассистент',NULL);
      INSERT INTO instagram.assistant_unread_results VALUES
      ('${company}','a','mid1','confirmed','2024-02-27 21:01Z'),
      ('${other}','a','mid2','failed',now()), ('${company}','b','mid2','changed',now())`);
    const response = await get(period + '&company_id=' + other);
    expect(response.status).toBe(200);
    const anna = { username: 'anna', full_name: 'Анна' };
    const noObservation = { incoming_status: null, incoming_checked_at: null };
    const unknown = { status: 'unknown', checked_at: null, ...noObservation };
    expect(await response.json()).toEqual({
      from: '2024-02-28', to: '2024-03-01', page: 1, pageSize: 50, users: 2, messages: 4,
      days: [
        { ...noIncoming, day: '2024-02-28', users: 1, messages: 2 }, { ...noIncoming, day: '2024-02-29', users: 0, messages: 0 },
        { ...noIncoming, day: '2024-03-01', users: 2, messages: 2 },
      ],
      items: [
        { username: null, full_name: null, sent_at: '2024-03-01T15:59:59.999999-05:00', body: 'Конец', msg_type: 'text', ...unknown },
        { ...anna, sent_at: '2024-02-29T16:00:00-05:00', body: 'Повтор', msg_type: 'text', ...unknown },
        { ...anna, sent_at: '2024-02-28T15:59:00-05:00', body: '', msg_type: 'media', ...unknown },
        { ...anna, sent_at: '2024-02-27T16:00:00-05:00', body: 'Старт', msg_type: 'text',
          status: 'confirmed', checked_at: '2024-02-27T16:01:00-05:00', ...noObservation },
      ],
    });
  });

  it('новое входящее: возвращает наблюдение по ответу и сводку за весь день', async () => {
    await db.query(`INSERT INTO instagram.threads(company_id,thread_id) VALUES ('${company}','new');
      INSERT INTO instagram.messages(company_id,thread_id,ig_id,sent_at,body,from_me,author_name)
      SELECT '${company}','new','reply-' || n,'2025-02-01 10:00Z',n::text,true,'Ассистент'
      FROM generate_series(1,51) n;
      INSERT INTO instagram.assistant_unread_results VALUES
      ('${company}','new','reply-9','confirmed','2025-02-01 10:00:20Z');
      INSERT INTO instagram.assistant_incoming_results VALUES
      ('${company}','new','reply-9','incoming_read','2025-02-01 10:01Z'),
      ('${company}','new','reply-8','incoming_unknown','2025-02-01 10:02Z'),
      ('${company}','new','reply-1','incoming_unread','2025-02-01 10:03Z')`);
    const response = await get('from=2025-02-01&to=2025-02-01');
    expect(await response.json()).toMatchObject({ users: 1, messages: 51,
      days: [{ day: '2025-02-01', incoming_unread: 1, incoming_read: 1, incoming_unknown: 1 }],
      items: expect.arrayContaining([
        expect.objectContaining({ body: '9', status: 'confirmed', checked_at: '2025-02-01T05:00:20-05:00',
          incoming_status: 'incoming_read', incoming_checked_at: '2025-02-01T05:01:00-05:00' }),
        expect.objectContaining({ body: '8', status: 'unknown', checked_at: null,
          incoming_status: 'incoming_unknown', incoming_checked_at: '2025-02-01T05:02:00-05:00' }),
      ]),
    });
  });

  it('при одинаковом времени страницы стабильны, итоги не зависят от страницы', async () => {
    await db.query(`INSERT INTO instagram.threads(company_id,thread_id) VALUES ('${company}','pages');
      INSERT INTO instagram.messages(company_id,thread_id,ig_id,sent_at,body,from_me,author_name)
      SELECT '${company}','pages','key-' || n,'2025-01-01 10:00Z',n::text,true,'Ассистент'
      FROM generate_series(100,151) n`);
    const expected = Array.from({ length: 52 }, (_, i) => String(151 - i));
    for (const page of [1, 2, 3]) {
      const response = await get(`from=2025-01-01&to=2025-01-01&page=${page}`);
      expect(response.status).toBe(200);
      const data = await response.json() as { items: { body: string }[] };
      expect(data).toMatchObject({ page, pageSize: 50, users: 1, messages: 52,
        days: [{ day: '2025-01-01', users: 1, messages: 52 }] });
      expect(data.items.map(item => item.body)).toEqual(expected.slice((page - 1) * 50, page * 50));
    }
  });
});
