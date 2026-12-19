import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
const { chromium } = await import(process.env.SAMAYA_PLAYWRIGHT_PATH || 'playwright');
const browser = await chromium.launch({ channel: 'chrome' });
try {
  for (const width of [1280, 393]) {
    const page = await browser.newPage({ viewport: { width, height: 850 }, hasTouch: true });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    let release, delayed, start = 0, count = 50;
    const media = new Promise(resolve => { release = resolve; });
    await page.route('**/*', async route => {
      const { hostname, pathname } = new URL(route.request().url());
      if (hostname !== 'samaya.test') return route.abort();
      if (pathname === '/api/instagram/threads') {
        return route.fulfill({ json: ['A', 'B'].map(thread_id => ({ thread_id, username: thread_id })) });
      }
      const chat = pathname.match(/^\/api\/instagram\/threads\/(.)\/messages$/)?.[1];
      if (chat) {
        if (chat === 'A' && delayed) await delayed;
        return route.fulfill({ json: Array.from({ length: count }, (_, i) => ({
          ig_id: chat + i, body: chat + i, has_media: chat === 'A' ? i === 49 : i >= 52,
        })).slice(start) });
      }
      if (pathname === '/api/instagram/media/A49') {
        await media;
        return route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="180" height="300"/>' });
      }
      if (pathname.startsWith('/api/')) return route.fulfill({ json: [] });
      if (pathname === '/' || /^\/[\w.-]+\.(css|js)$/.test(pathname)) {
        return route.fulfill({ path: fileURLToPath(new URL('../dist/' + (pathname.slice(1) || 'index.html'), import.meta.url)) });
      }
      return route.abort();
    });
    await page.addInitScript(() => {
      localStorage.setItem('access_token', 'e30.' + btoa(JSON.stringify({ role: 'owner', exp: 4102444800 })) + '.test');
      localStorage.setItem('user', JSON.stringify({ id: 'u1', role: 'owner' }));
      const interval = window.setInterval;
      window.setInterval = (fn, ms, ...args) => {
        if (ms === 7000) window.poll = fn;
        return interval(fn, ms === 7000 ? 60000 : ms, ...args);
      };
    });
    await page.goto('https://samaya.test/#messages');
    const open = id => page.locator(`.ig-thread[data-id="${id}"]`).tap();
    const list = page.locator('#igChatList');
    const frames = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    async function bottom(label) {
      await frames();
      const gap = await list.evaluate(el => el.scrollHeight - el.clientHeight - el.scrollTop);
      console.log(width, label, gap);
      assert.ok(Math.abs(gap) <= 1, `${label}: ${gap}px`);
    }
    await open('A');
    await list.getByText('A49', { exact: true }).waitFor();
    assert.ok(await list.evaluate(el => el.scrollHeight > el.clientHeight + 500 && el.clientHeight > 0));
    await bottom('Открытие');
    release();
    await page.waitForFunction(() => document.querySelector('#igChatList img')?.naturalHeight === 300);
    await bottom('Загрузка фото');
    const history = async () => {
      await list.evaluate(el => { el.scrollTop -= 180; });
      await frames();
      return list.evaluate(el => el.scrollTop);
    };
    const top = await history();
    const photo = await list.locator('img').elementHandle();
    async function poll() {
      const refreshed = page.waitForResponse(r => r.url().endsWith('/instagram/drafts'));
      await page.evaluate(() => window.poll());
      await refreshed;
      await frames();
    }
    await poll();
    assert.equal(await list.evaluate(el => el.scrollTop), top, 'Опрос сдвинул историю');
    assert.ok(await photo.evaluate(el => el.isConnected), 'Опрос пересоздал фото');
    count++;
    await poll();
    await list.getByText('A50', { exact: true }).waitFor();
    assert.equal(await list.evaluate(el => el.scrollTop), top, 'Новое сообщение сдвинуло историю');
    const anchor = list.getByText('A45', { exact: true });
    const y = (await anchor.boundingBox()).y;
    start = 1;
    await poll();
    assert.equal((await anchor.boundingBox()).y, y, 'Сдвиг окна истории изменил место чтения');
    assert.ok(await photo.evaluate(el => el.isConnected), 'Опрос окна пересоздал фото');
    await list.evaluate(el => { el.scrollTop = el.scrollHeight; });
    await frames();
    count++;
    await poll();
    await list.getByText('A51', { exact: true }).waitFor();
    await bottom('Новое сообщение');
    let resume;
    delayed = new Promise(resolve => { resume = resolve; });
    const pending = page.waitForRequest('**/threads/A/messages');
    await open('A');
    const request = await pending;
    await open('B');
    await list.getByText('B51', { exact: true }).waitFor();
    await bottom('Переход в B');
    const reading = await history();
    resume();
    await (await request.response()).finished();
    await frames();
    assert.equal(await list.locator('.ig-msg-body').last().innerText(), 'B51', 'Поздний ответ A заменил B');
    assert.equal(await list.evaluate(el => el.scrollTop), reading);
    console.log(width, 'История и смена чата OK');
    // Пока первое фото загружается, опрос удаляет его строку, но не следующую.
    for (const status of [200, 404]) {
      const first = count;
      const blocked = page.waitForRequest(`**/media/B${first}`);
      let unblock;
      const gate = new Promise(resolve => { unblock = resolve; });
      await page.route(`**/media/B${first}`, async route => {
        await gate;
        await route.fulfill({ status, body: '' });
      }, { times: 1 });
      await page.route(`**/media/B${first + 1}`, route => route.fulfill({
        contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>',
      }), { times: 1 });
      count += 2;
      await poll();
      await blocked;
      const next = await list.locator(`img[data-media$="/B${first + 1}"]`).elementHandle();
      start = first + 1;
      await poll();
      await list.locator(`img[data-media$="/B${first}"]`).waitFor({ state: 'detached' });
      assert.ok(await next.evaluate(el => el.isConnected && !el.src));
      unblock();
      await page.waitForFunction(el => el.isConnected && el.naturalHeight === 10, next);
      console.log(width, 'Очередь фото после сдвига окна OK', status);
    }
    assert.deepEqual(errors, []);
    await page.close();
  }
} finally { await browser.close(); }
