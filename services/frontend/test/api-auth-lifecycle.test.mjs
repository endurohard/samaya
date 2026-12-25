import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const app = await readFile(new URL('../src/app.js', import.meta.url), 'utf8');
const endpoint = '/api/salons/schedule/m1';
const payload = { items: [{ work_date: '2027-02-04', city: 'Каспийск' }] };
const ok = data => ({ ok: true, status: 200, json: async () => data });
const unauthorized = { ok: false, status: 401, json: async () => ({ error: 'expired' }) };
function deferred() {
  let resolve;
  const promise = new Promise(r => { resolve = r; });
  return { promise, resolve };
}

// Запускаем настоящие обработчики входа/выхода и HTTP-обёртку app.js; заменяем только среду и ответы сети.
function setup(respond) {
  const values = new Map([['access_token', 'A'], ['refresh_token', 'refresh-A'], ['user', '{"id":"a"}']]);
  const fetches = [], handlers = {};
  const context = {
    localStorage: {
      getItem: key => values.get(key) ?? null,
      setItem: (key, value) => values.set(key, String(value)),
      removeItem: key => values.delete(key),
    },
    crypto: globalThis.crypto,
    Event, window: { dispatchEvent() {} }, document: { getElementById() {} },
    els: {
      apiLog: { textContent: '' }, authError: { hidden: true },
      loginForm: { addEventListener: (_, fn) => { handlers.login = fn; } },
      registerForm: { addEventListener() {} }, logoutBtn: { addEventListener() {} },
    },
    FormData: class { get(key) { return { identifier: 'fixture@example.test', password: 'fixture' }[key]; } },
    renderAuth() {}, setView() {},
    fetch: async (path, { method, headers, body }) => {
      const request = { path, method, access: headers.Authorization, body: body && JSON.parse(body) };
      fetches.push(request);
      if (path === '/api/auth/login') return ok(context.loginReply);
      return respond(request);
    },
  };
  const section = (start, end) => {
    const from = app.indexOf(start), to = app.indexOf(end, from);
    assert.ok(from >= 0 && to > from);
    return app.slice(from, to);
  };
  const api = runInNewContext([
    section('  const store = {', '  // Блок пользователя'),
    section('  // ===== Login =====', '  // ===== Add service ====='),
    section('  // Single-flight refresh:', '  // Загрузка файла:'),
    '({ apiCall, doLogout })',
  ].join('\n'), context);
  const login = async (id, access = 'B') => {
    context.loginReply = { access_token: access, refresh_token: `refresh-${access}`, user: { id } };
    await handlers.login({ preventDefault() {} });
  };
  return { ...api, login, fetches, currentAccess: () => values.get('access_token') };
}

for (const id of ['a', 'b']) {
  test(`Запоздалый 401 после повторного входа (${id}) не переносит PUT в новую сессию`, async () => {
    const put = deferred();
    const app = setup(({ path, access }) => {
      if (path === endpoint) return access === 'Bearer A' ? put.promise : ok({ updated: 1 });
      if (path === '/api/auth/refresh') return ok({ access_token: 'B-rotated' });
      return ok({});
    });
    const update = app.apiCall('PUT', endpoint, payload);
    await app.doLogout();
    await app.login(id);
    put.resolve(unauthorized);
    assert.equal((await update).ok, false);
    assert.deepEqual(app.fetches.filter(r => r.method === 'PUT').map(r => r.access), ['Bearer A']);
    assert.equal(app.fetches.some(r => r.path === '/api/auth/refresh'), false);
    assert.equal(app.currentAccess(), 'B');
  });
}

test('Запоздалый ответ refresh старого сеанса не перезаписывает новый токен', async () => {
  const refreshing = deferred(), refresh = deferred();
  const app = setup(({ path, access }) => {
    if (path === endpoint) return access === 'Bearer A' ? unauthorized : ok({ updated: 1 });
    if (path === '/api/auth/refresh') { refreshing.resolve(); return refresh.promise; }
    return ok({});
  });
  const update = app.apiCall('PUT', endpoint, payload);
  await refreshing.promise;
  await app.doLogout();
  await app.login('b');
  refresh.resolve(ok({ access_token: 'A-rotated', refresh_token: 'refresh-A-rotated' }));
  assert.equal((await update).ok, false);
  assert.equal(app.fetches.filter(r => r.method === 'PUT').length, 1);
  assert.equal(app.currentAccess(), 'B');
});

test('Отложенный 401 в том же сеансе использует уже обновлённый access без второго refresh', async () => {
  const put = deferred();
  const app = setup(({ path, access }) => {
    if (path === endpoint && access === 'Bearer A') return put.promise;
    if (path === '/api/auth/refresh') return ok({ access_token: 'A-rotated', refresh_token: 'refresh-A-rotated' });
    if (path === '/other' && access === 'Bearer A') return unauthorized;
    return ok({ updated: 1 });
  });
  const update = app.apiCall('PUT', endpoint, payload);
  assert.equal((await app.apiCall('GET', '/other')).ok, true);
  put.resolve(unauthorized);
  assert.equal((await update).ok, true);
  assert.equal(app.fetches.filter(r => r.path === '/api/auth/refresh').length, 1);
  assert.deepEqual(app.fetches.filter(r => r.method === 'PUT').map(r => [r.access, r.body]), [['Bearer A', payload], ['Bearer A-rotated', payload]]);
});

test('Параллельные 401 одного сеанса делят один refresh', async () => {
  const refreshing = deferred(), refresh = deferred();
  const app = setup(({ path, access }) => {
    if (path === '/api/auth/refresh') { refreshing.resolve(); return refresh.promise; }
    return access === 'Bearer A' ? unauthorized : ok({ updated: 1 });
  });
  const requests = ['/first', '/second'].map(path => app.apiCall('PUT', path, payload));
  await refreshing.promise;
  refresh.resolve(ok({ access_token: 'A-rotated', refresh_token: 'refresh-A-rotated' }));
  assert.deepEqual((await Promise.all(requests)).map(r => r.ok), [true, true]);
  assert.deepEqual(app.fetches.filter(r => r.path === '/api/auth/refresh').map(r => r.body), [{ refresh_token: 'refresh-A' }]);
  assert.deepEqual(app.fetches.filter(r => r.access === 'Bearer A-rotated').map(r => r.path), ['/first', '/second']);
});

test('Выход инвалидирует старый PUT до ответа сервера на logout', async () => {
  const put = deferred(), logout = deferred();
  const app = setup(({ path }) => {
    if (path === endpoint) return put.promise;
    if (path === '/api/auth/logout') return logout.promise;
    return ok({ access_token: 'A-rotated' });
  });
  const update = app.apiCall('PUT', endpoint, payload);
  const exiting = app.doLogout();
  put.resolve(unauthorized);
  assert.equal((await update).ok, false);
  assert.equal(app.currentAccess(), undefined);
  assert.equal(app.fetches.some(r => r.path === '/api/auth/refresh'), false);
  logout.resolve(ok({}));
  await exiting;
});
