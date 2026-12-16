import { beforeAll, afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import { Pool } from 'pg';
import { existsSync, readFileSync } from 'node:fs';
import type { Server } from 'node:http';
import { SignJWT } from 'jose';

const enabled = !!process.env.STAFF_CITIES_TEST_DATABASE_URL;
vi.mock('../db', async () => {
  const { Pool } = await import('pg');
  return { pool: new Pool({ connectionString: process.env.STAFF_CITIES_TEST_DATABASE_URL }) };
});
const company = '10000000-0000-4000-8000-000000000001';
const otherCompany = '10000000-0000-4000-8000-000000000002';
const master = '20000000-0000-4000-8000-000000000001';
const migration = '../../database/migrations/091_staff_work_cities.sql';
let pool: Pool; let server: Server; let base: string;
async function token(role = 'owner', company_id = company) {
  return new SignJWT({ type: 'access', role, company_id }).setProtectedHeader({ alg: 'HS256' })
    .setSubject('30000000-0000-4000-8000-000000000001').setExpirationTime('5m')
    .sign(new TextEncoder().encode(process.env.JWT_SECRET!));
}
async function call(path = '', method = 'GET', body?: unknown, auth?: string | null) {
  const response = await fetch(base + path, { method, headers: {
    'content-type': 'application/json', ...(auth === null ? {} : { authorization: `Bearer ${auth ?? await token()}` }),
  }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: response.status, body: await response.json() as any };
}

describe.skipIf(!enabled)('Города сотрудника: PostgreSQL + HTTP + настоящий JWT', () => {
  beforeAll(async () => {
    const target = new URL(process.env.STAFF_CITIES_TEST_DATABASE_URL!);
    if (target.hostname !== '127.0.0.1' || target.port !== '55629' || target.pathname !== '/samaya_staff_cities_test') {
      throw new Error('Только собственная локальная БД samaya_staff_cities_test на 127.0.0.1:55629');
    }
    pool = new Pool({ connectionString: target.toString() });
    await pool.query('DROP SCHEMA IF EXISTS salons CASCADE; CREATE SCHEMA salons; CREATE EXTENSION IF NOT EXISTS "uuid-ossp"; CREATE EXTENSION IF NOT EXISTS citext');
    for (const filename of ['002_salons.sql', '009_masters_card.sql', '021_master_commission_pool.sql']) {
      await pool.query(readFileSync(`../../database/migrations/${filename}`, 'utf8'));
    }
    await pool.query(`INSERT INTO salons.masters(id, company_id, display_name, notes) VALUES ($1,$2,'Сотрудник','Не менять')`, [master, company]);
    if (existsSync(migration)) await pool.query(readFileSync(migration, 'utf8'));
    const { default: router } = await import('../routes/masters');
    const { errorHandler } = await import('../middleware');
    const app = express(); app.use(express.json()); app.use('/api/salons/masters', router); app.use(errorHandler);
    app.use('/api', (_req, res) => res.json({ items: [] }));
    app.use(express.static('../frontend/dist'));
    server = app.listen(0, '127.0.0.1'); await new Promise<void>(resolve => server.once('listening', resolve));
    base = `http://127.0.0.1:${(server.address() as any).port}/api/salons/masters`;
  });
  beforeEach(async () => {
    await pool.query('TRUNCATE salons.masters CASCADE');
    await pool.query(`INSERT INTO salons.masters(id, company_id, display_name, notes) VALUES ($1,$2,'Сотрудник','Не менять')`, [master, company]);
  });
  afterAll(async () => {
    if (server) await new Promise<void>(resolve => server.close(() => resolve()));
    if (pool) await pool.end();
    const db = await import('../db'); await db.pool.end();
  });

  it.skipIf(!process.env.STAFF_CITIES_BROWSER)('built UI: legacy и выбор одного/обоих городов доступны на 1280/393', async () => {
    const playwrightPath = process.env.SAMAYA_PLAYWRIGHT_PATH!;
    const { chromium } = await import(playwrightPath);
    const browser = await chromium.launch({ channel: 'chrome', headless: true });
    try {
      for (const width of [1280,393]) {
        await pool.query(`DELETE FROM salons.masters WHERE company_id=$1 AND display_name='Повтор чтения'`, [company]);
        await pool.query(`UPDATE salons.masters SET first_name='Анна',last_name='Тест',position='Врач',category='Врач',phone='+79990000000',email='fixture@example.test',notes='Не менять',work_cities=null WHERE id=$1`, [master]);
        const page = await browser.newPage({ viewport: { width, height: 900 } });
        page.setDefaultTimeout(3000);
        await page.route('**/*', (route: any) => new URL(route.request().url()).origin === new URL(base).origin ? route.continue() : route.abort());
        const writes: any[] = []; const reads: string[] = []; const errors: string[] = [];
        page.on('request', (req: any) => {
          if (req.url().startsWith(base + '/')) {
            if (req.method() === 'PATCH') writes.push(req.postDataJSON());
            if (req.method() === 'GET') reads.push(req.url());
          }
        });
        page.on('dialog', (dialog: any) => { errors.push('native dialog: ' + dialog.type()); void dialog.dismiss(); });
        page.on('pageerror', (error: Error) => errors.push(error.message));
        const role = width === 393 ? 'admin' : 'owner';
        const auth = await token(role);
        await page.addInitScript(({ access, role }: { access: string; role: string }) => {
          localStorage.setItem('access_token', access);
          localStorage.setItem('user', JSON.stringify({ id: '30000000-0000-4000-8000-000000000001', role, full_name: 'Тест' }));
        }, { access: auth, role });
        await page.goto(base.replace('/api/salons/masters', '') + '/#masters', { waitUntil: 'domcontentloaded' });
        await page.locator(`[data-master-id="${master}"]`).first().click();
        await page.locator('#mcModal').waitFor({ state: 'visible' });
        const city = page.locator('#mcProfileForm').getByLabel('Города работы', { exact: true });
        expect(await city.count()).toBe(1);
        expect(await city.inputValue()).toBe('');
        expect(await city.locator('option').allTextContents()).toEqual(['Не указаны', 'Москва', 'Каспийск', 'Москва — Каспийск']);
        await city.scrollIntoViewIfNeeded();
        const box = await city.boundingBox();
        expect(box.x).toBeGreaterThanOrEqual(0); expect(box.x + box.width).toBeLessThanOrEqual(width);
        for (const [value, expected] of [['Москва', ['Москва']], ['both', ['Москва','Каспийск']], ['Каспийск',['Каспийск']], ['',null]] as const) {
          await city.selectOption(value);
          const readCount = reads.length;
          const response = page.waitForResponse((r: any) => r.url().endsWith(`/api/salons/masters/${master}`) && r.request().method() === 'PATCH');
          await page.locator('#mcProfileForm [type="submit"]').click();
          expect((await response).status()).toBe(200);
          expect(writes.at(-1)).toEqual({ first_name: 'Анна', last_name: 'Тест', position: 'Врач', category: 'Врач', phone: '+79990000000', email: 'fixture@example.test', notes: 'Не менять', provides_services: true, work_cities: expected });
          await page.waitForFunction(() => document.getElementById('mcProfileError')?.textContent === 'Сохранено ✓');
          expect(reads.length).toBe(readCount + 1);
          expect((await call(`/${master}`)).body.work_cities).toEqual(expected);
        }
        let failure = 'pending';
        let releasePatch!: () => void; let enteredPatch!: () => void;
        const patchGate = new Promise<void>(resolve => { releasePatch = resolve; });
        const patchEntered = new Promise<void>(resolve => { enteredPatch = resolve; });
        await page.route(base + '/' + master, async (route: any) => {
          if (route.request().method() === 'PATCH' && failure === 'pending') { enteredPatch(); await patchGate; }
          if (route.request().method() === 'PATCH' && failure === 'patch') return route.fulfill({ status: 400, json: { error: 'fixture rejected' } });
          if (route.request().method() === 'GET' && failure === 'read') return route.fulfill({ status: 503, json: { error: 'fixture readback unavailable' } });
          return route.continue();
        });
        const beforePending = writes.length;
        await page.locator('#mcProfileForm [type="submit"]').click();
        await patchEntered;
        const busy = await page.locator('#mcProfileForm [type="submit"]').isDisabled();
        const cityBusy = await city.isDisabled();
        await page.locator('#mcProfileForm').evaluate((form: HTMLFormElement) => form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
        releasePatch();
        expect(busy).toBe(true); expect(cityBusy).toBe(true);
        await page.waitForFunction(() => document.getElementById('mcProfileError')?.textContent === 'Сохранено ✓');
        expect(writes.length).toBe(beforePending + 1);
        failure = 'patch';
        await city.selectOption('both');
        await page.locator('#mcProfileForm [type="submit"]').click();
        await page.waitForFunction(() => document.getElementById('mcProfileError')?.textContent?.includes('fixture rejected'));
        expect(await city.inputValue()).toBe('both');
        expect(await page.locator('#mcProfileError').evaluate((el: HTMLElement) => el.style.color)).not.toBe('rgb(22, 163, 74)');
        expect((await call(`/${master}`)).body.work_cities).toBeNull();
        await page.waitForTimeout(1900);
        expect(await page.locator('#mcProfileError').isVisible()).toBe(true);
        failure = 'read';
        await page.locator('#mcProfileForm [type="submit"]').click();
        await page.waitForFunction(() => document.getElementById('mcProfileError')?.textContent?.includes('Не удалось подтвердить'));
        expect(await city.inputValue()).toBe('both');
        expect((await call(`/${master}`)).body.work_cities).toEqual(['Москва','Каспийск']);
        failure = '';
        await city.selectOption('');
        await page.locator('#mcProfileForm [type="submit"]').click();
        await page.waitForFunction(() => document.getElementById('mcProfileError')?.textContent === 'Сохранено ✓');
        await city.selectOption('Москва');
        await page.locator('#mcClose').click();
        expect(await page.locator('#mcModal').isVisible()).toBe(true);
        expect(await page.locator('#mcProfileDiscard').isVisible()).toBe(true);
        await page.locator('#mcProfileKeep').click();
        expect(await city.inputValue()).toBe('Москва');
        await page.locator('[data-mc-tab="schedule"]').click();
        await page.locator('[data-mc-tab="profile"]').click();
        expect(await city.inputValue()).toBe('Москва');
        const statusResponse = page.waitForResponse((r: any) => r.url().endsWith(`/api/salons/masters/${master}`) && r.request().method() === 'PATCH');
        await page.locator('[data-mc-status="active"]').click();
        await statusResponse;
        expect(await city.inputValue()).toBe('Москва');
        await page.locator('#mcClose').click();
        await page.locator('#mcProfileDiscardConfirm').click();
        expect(await page.locator('#mcModal').isVisible()).toBe(false);
        expect((await call(`/${master}`)).body.work_cities).toBeNull();
        await page.locator('#addMasterToggle').click();
        await page.locator('#mDisplayName').fill('Новый сотрудник');
        await page.locator('#mPosition').fill('Ассистент');
        await page.locator('#mPhone').fill('+79990000001');
        await page.locator('#mProvidesServices').uncheck();
        const createCity = page.locator('#addMasterForm').getByLabel('Города работы', { exact: true });
        expect(await createCity.count()).toBe(1);
        expect(await createCity.inputValue()).toBe('');
        await createCity.selectOption('both');
        const createResponse = page.waitForResponse((r: any) => r.url().endsWith('/api/salons/masters') && r.request().method() === 'POST');
        await page.locator('#addMasterForm [type="submit"]').click();
        const createdResponse = await createResponse;
        expect(createdResponse.request().postDataJSON()).toEqual({ display_name: 'Новый сотрудник', position: 'Ассистент', phone: '+79990000001', provides_services: false, work_cities: ['Москва','Каспийск'] });
        expect(createdResponse.status()).toBe(201);
        const created = await createdResponse.json();
        await page.waitForFunction(() => !document.getElementById('addMasterBlock')?.hasAttribute('open'));
        expect(reads.some(url => url.endsWith(`/${created.id}`))).toBe(true);
        expect((await call(`/${created.id}`)).body).toMatchObject({ work_cities: ['Москва','Каспийск'], phone: '+79990000001', provides_services: false });
        await page.locator('#addMasterToggle').click();
        await page.locator('#mDisplayName').fill('Повтор чтения');
        await createCity.selectOption('Каспийск');
        let createFailure = 'post'; let postCount = 0;
        await page.route(base, async (route: any) => {
          if (route.request().method() === 'POST') {
            postCount++;
            if (createFailure === 'post') return route.fulfill({ status: 400, json: { error: 'fixture create rejected' } });
          }
          return route.continue();
        });
        await page.route(base + '/*', async (route: any) => {
          if (route.request().method() === 'GET' && createFailure === 'read') return route.fulfill({ status: 503, json: { error: 'fixture create readback unavailable' } });
          return route.continue();
        });
        await page.locator('#addMasterForm [type="submit"]').click();
        await page.waitForFunction(() => document.getElementById('addMasterError')?.textContent?.includes('fixture create rejected'));
        expect(await createCity.inputValue()).toBe('Каспийск');
        createFailure = 'read';
        await page.locator('#addMasterForm [type="submit"]').click();
        await page.waitForFunction(() => document.getElementById('addMasterError')?.textContent?.includes('Не удалось подтвердить'));
        expect(await createCity.inputValue()).toBe('Каспийск');
        expect(postCount).toBe(2);
        createFailure = '';
        await page.locator('#addMasterForm [type="submit"]').click();
        await page.waitForFunction(() => !document.getElementById('addMasterBlock')?.hasAttribute('open'));
        expect(postCount).toBe(2);
        expect((await pool.query(`SELECT work_cities FROM salons.masters WHERE display_name='Повтор чтения' AND company_id=$1`, [company])).rows).toEqual([{ work_cities: ['Каспийск'] }]);
        // Ответ A приходит после правки B. Проверяем адрес реального сохранения, а не только видимый черновик.
        const urlA = `${base}/${created.id}`;
        const rowA = page.locator(`[data-master-id="${created.id}"]`).first();
        const rowB = page.locator(`[data-master-id="${master}"]`).first();
        for (const method of ['PATCH', 'GET']) {
          if (method === 'PATCH') {
            await rowA.click();
            await page.locator('#mcModal').waitFor({ state: 'visible' });
          }
          let release!: () => void;
          const gate = new Promise<void>(resolve => { release = resolve; });
          await page.route(urlA, async (route: any) => {
            const response = await route.fetch();
            await gate;
            await route.fulfill({ response });
          }, { times: 1 });
          const delayed = (req: any) => req.url() === urlA && req.method() === method;
          const started = page.waitForRequest(delayed);
          const finished = page.waitForEvent('requestfinished', delayed);
          if (method === 'PATCH') await page.locator('[data-mc-status="active"]').click();
          else await rowA.click();
          await started;
          if (method === 'PATCH') await page.locator('#mcClose').click();
          await rowB.click();
          const value = method === 'PATCH' ? 'Москва' : 'Каспийск';
          await city.selectOption(value);
          release();
          await finished;
          const saved = page.waitForResponse((res: any) => res.url().startsWith(base + '/') && res.request().method() === 'PATCH');
          await page.locator('#mcProfileForm [type="submit"]').click();
          const result = await saved;
          expect(result.url()).toBe(`${base}/${master}`);
          expect(result.request().postDataJSON().work_cities).toEqual([value]);
          await page.waitForFunction(() => document.getElementById('mcProfileError')?.textContent === 'Сохранено ✓');
          expect((await call(`/${master}`)).body.work_cities).toEqual([value]);
          expect((await call(`/${created.id}`)).body.work_cities).toEqual(['Москва','Каспийск']);
          await page.locator('#mcClose').click();
        }
        // Задерживаем уже сформированный ответ статуса внутри одной карточки.
        await rowB.click();
        await city.waitFor();
        const selfUrl = `${base}/${master}`;
        let unblock!: () => void, captured!: () => void;
        const hold = new Promise<void>(resolve => { unblock = resolve; });
        const ready = new Promise<void>(resolve => { captured = resolve; });
        await page.route(selfUrl, async (route: any) => {
          const response = await route.fetch();
          expect((await response.json()).work_cities).toEqual(['Каспийск']);
          captured(); await hold; await route.fulfill({ response });
        }, { times: 1 });
        const statusDone = page.waitForEvent('requestfinished', (r: any) => r.url() === selfUrl && r.method() === 'PATCH' && 'is_active' in r.postDataJSON());
        await page.locator('[data-mc-status="active"]').click();
        await ready;
        await city.selectOption('Москва');
        const submitProfile = async () => {
          const sent = page.waitForResponse((res: any) => res.url() === selfUrl && res.request().method() === 'PATCH');
          await page.locator('#mcProfileForm [type="submit"]').click();
          const body = (await sent).request().postDataJSON();
          await page.waitForFunction(() => !document.querySelector<HTMLSelectElement>('#mcWorkCities')?.disabled && document.getElementById('mcProfileError')?.textContent === 'Сохранено ✓');
          return body;
        };
        expect((await submitProfile()).work_cities).toEqual(['Москва']);
        unblock(); await statusDone;
        await page.locator('#mcNotes').fill('После смены статуса');
        expect((await submitProfile()).work_cities).toEqual(['Москва']);
        expect((await call(`/${master}`)).body.work_cities).toEqual(['Москва']);
        expect(errors).toEqual([]);
        await page.close();
      }
    } finally { await browser.close(); }
  }, 30000);

  it('PATCH меняет города, отсутствие сохраняет, null очищает; прочие поля и услуги не меняются', async () => {
    await pool.query(`INSERT INTO salons.services(id,company_id,name) VALUES ('40000000-0000-4000-8000-000000000001',$1,'Услуга') ON CONFLICT DO NOTHING`, [company]);
    await pool.query(`INSERT INTO salons.master_services(master_id, service_id) VALUES ($1,'40000000-0000-4000-8000-000000000001')`, [master]);
    const before = (await call(`/${master}`)).body;
    for (const work_cities of [['Москва'], ['Каспийск','Москва'], null]) {
      expect(await call(`/${master}`, 'PATCH', { work_cities })).toMatchObject({ status: 200, body: { work_cities } });
      const after = (await call(`/${master}`)).body;
      expect(after).toEqual({ ...before, updated_at: after.updated_at, work_cities });
      expect(await call(`/${master}`, 'PATCH', { notes: 'Новая заметка' })).toMatchObject({ status: 200, body: { work_cities } });
      expect((await call(`/${master}`)).body.work_cities).toEqual(work_cities);
      await call(`/${master}`, 'PATCH', { notes: before.notes });
    }
  });

  it('отклоняет invalid array до записи и не меняет прочие поля', async () => {
    const before = (await call(`/${master}`)).body;
    for (const work_cities of [[], ['Москва','Москва'], ['Москва','Каспийск','Москва'], ['Самара'], ['москва'], [' Москва'], [null], [['Москва']], 'Москва', {}, 1, false]) {
      expect((await call('', 'POST', { display_name: 'Нельзя создать', work_cities })).status).toBe(400);
      expect((await call(`/${master}`, 'PATCH', { work_cities, notes: 'Нельзя изменить' })).status).toBe(400);
      expect((await call(`/${master}`)).body).toEqual(before);
    }
    expect((await call()).body.items).toHaveLength(1);
  });

  it('JWT, owner/admin и tenant scope остаются прежними', async () => {
    for (const path of ['', `/${master}`]) expect((await call(path, 'GET', undefined, null)).status).toBe(401);
    expect((await call('', 'POST', { display_name: 'Нет', work_cities: ['Москва'] }, null)).status).toBe(401);
    expect((await call(`/${master}`, 'PATCH', { work_cities: ['Москва'] }, 'bad-token')).status).toBe(401);
    for (const role of ['master', 'manager', 'receptionist']) {
      const auth = await token(role);
      expect((await call('', 'POST', { display_name: 'Нет', work_cities: ['Москва'] }, auth)).status).toBe(403);
      expect((await call(`/${master}`, 'PATCH', { work_cities: ['Москва'] }, auth)).status).toBe(403);
    }
    const foreign = await token('owner', otherCompany);
    expect((await call('', 'GET', undefined, foreign)).body.items).toEqual([]);
    expect((await call(`/${master}`, 'GET', undefined, foreign)).status).toBe(404);
    expect((await call(`/${master}`, 'PATCH', { work_cities: ['Москва'] }, foreign)).status).toBe(404);
    expect((await call(`/${master}`)).body.work_cities).toBeNull();
    for (const role of ['owner','admin']) {
      const auth = await token(role);
      expect((await call(`/${master}`, 'PATCH', { work_cities: ['Каспийск'] }, auth)).status).toBe(200);
      expect((await call('', 'POST', { display_name: 'Да', work_cities: ['Москва'] }, auth)).status).toBe(201);
    }
  });

  it('GET списка и карточки возвращают точные города, legacy возвращается null', async () => {
    expect(await call(`/${master}`)).toMatchObject({ status: 200, body: { work_cities: null } });
    await pool.query('UPDATE salons.masters SET work_cities=$1 WHERE id=$2', [['Каспийск','Москва'], master]);
    expect(await call(`/${master}`)).toMatchObject({ status: 200, body: { work_cities: ['Каспийск','Москва'], notes: 'Не менять' } });
    expect(await call()).toMatchObject({ status: 200, body: { items: [{ id: master, work_cities: ['Каспийск','Москва'] }] } });
  });

  it('POST сохраняет один/оба города и явный null, отсутствие поля остаётся legacy', async () => {
    for (const work_cities of [['Москва'], ['Каспийск'], ['Москва','Каспийск'], ['Каспийск','Москва'], null, undefined]) {
      const created = await call('', 'POST', { display_name: 'Новый', phone: '+79990000000', notes: 'Заметка', ...(work_cities === undefined ? {} : { work_cities }) });
      expect(created).toMatchObject({ status: 201, body: { work_cities: work_cities ?? null, display_name: 'Новый', phone: '+79990000000', notes: 'Заметка' } });
      expect((await pool.query('SELECT work_cities FROM salons.masters WHERE id=$1', [created.body.id])).rows[0].work_cities).toEqual(work_cities ?? null);
    }
  });

  it('миграция добавляет nullable legacy без backfill и повторный запуск сохраняет данные', async () => {
    const columns = await pool.query(`SELECT column_name, is_nullable, data_type FROM information_schema.columns WHERE table_schema='salons' AND table_name='masters' AND column_name='work_cities'`);
    expect(columns.rows).toEqual([{ column_name: 'work_cities', is_nullable: 'YES', data_type: 'ARRAY' }]);
    expect((await pool.query('SELECT work_cities FROM salons.masters WHERE id=$1', [master])).rows[0].work_cities).toBeNull();
    await pool.query('UPDATE salons.masters SET work_cities=$1 WHERE id=$2', [['Москва', 'Каспийск'], master]);
    await pool.query(readFileSync(migration, 'utf8'));
    expect((await pool.query('SELECT work_cities, notes FROM salons.masters WHERE id=$1', [master])).rows[0]).toEqual({ work_cities: ['Москва', 'Каспийск'], notes: 'Не менять' });
    for (const value of [[], ['Москва','Москва'], ['Самара'], [null], ['Москва',null], [['Москва']]]) {
      await expect(pool.query('UPDATE salons.masters SET work_cities=$1::text[] WHERE id=$2', [value, master])).rejects.toMatchObject({ code: '23514' });
    }
    for (const value of [null, ['Москва'], ['Каспийск'], ['Москва','Каспийск'], ['Каспийск','Москва']]) {
      await pool.query('UPDATE salons.masters SET work_cities=$1 WHERE id=$2', [value, master]);
    }
  });
});
