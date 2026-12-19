// Только synthetic DOM: запросы перехвачены, Instagram/Meta не открываем.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

process.env.DEFAULT_COMPANY_ID = 'chrome-fixture';
let testMode = false;
mock.module('pg', { defaultExport: { Pool: class {
  async query(sql) {
    if (sql.includes('ai.reply_is_unsafe')) return { rows: [] };
    return { rows: sql.includes('channel_settings') ? [{ test_mode: testMode, test_users: [] }] : [{ username: 'client' }] };
  }
} } });
process.env.INSTAGRAM_TEST_MODE = 'false';
process.env.INSTAGRAM_ALLOWLIST = '';
process.env.INSTAGRAM_SESSION_DIR = fileURLToPath(new URL('.', import.meta.url));
const { default: ig } = await import('../src/instagram.js');
const { createManualContext } = await import('../src/auto-reply-policy.js');
const manual = () => ({ context: createManualContext({ companyId: process.env.DEFAULT_COMPANY_ID, actorId: 'staff', target: { kind: 'dm', id: '123' } }) });
const live = () => ({ context: createManualContext({ companyId: process.env.DEFAULT_COMPANY_ID, actorId: 'staff', target: { kind: 'live', id: 'page' } }) });
const executablePath = process.env.COMPOSER_TEST_CHROME || [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/chromium', '/usr/bin/chromium-browser',
].find(p => fs.existsSync(p));

function html(kind) {
  const editor = kind === 'textarea' ? '<textarea placeholder="Message"></textarea>'
    : '<div role="textbox" contenteditable="true" style="min-height:40px"></div>';
  return `<!doctype html><body>${editor}<button id="send">Send</button><section id="sent"></section><script>
    const el = document.querySelector('textarea, [contenteditable]');
    const read = () => el.tagName === 'TEXTAREA' ? el.value : el.textContent;
    window.sent = []; window.failCleanup = false; window.deletions = 0;
    window.actions = [];
    const send = () => {
      window.sent.push(read());
      const p = document.createElement('p'); p.textContent = read();
      document.querySelector('#sent').append(p);
      if (el.tagName === 'TEXTAREA') el.value = ''; else el.textContent = '';
    };
    document.querySelector('#send').addEventListener('click', () => {
      window.actions.push('send.click'); send();
    });
    el.addEventListener('input', () => window.actions.push('input'));
    el.addEventListener('keydown', e => {
      window.actions.push(e.key);
      if (e.key === 'Backspace') {
        window.deletions++;
        if (window.failCleanup) e.preventDefault();
      }
      if (e.key !== 'Enter') return;
      e.preventDefault(); send();
    });
  </script></body>`;
}

async function fixture(browser, kind) {
  const page = await browser.newPage();
  await page.setRequestInterception(true);
  page.on('request', request => {
    if (request.url() === 'https://www.instagram.com/direct/t/123/') {
      return request.respond({ status: 200, contentType: 'text/html', body: html(kind) });
    }
    return request.abort();
  });
  await page.goto('https://www.instagram.com/direct/t/123/');
  ig.page = page; ig.isReady = true; ig._queue = Promise.resolve();
  return page;
}

async function read(page) {
  return page.$eval('textarea, [contenteditable]', el => el.tagName === 'TEXTAREA' ? el.value : el.textContent);
}

for (const kind of ['textarea', 'contenteditable']) {
  for (const transport of ['type', 'click']) {
    test(`offline central gate ${kind}: live/${transport} не отправляет poisoned DOM`, { timeout: 90000 }, async () => {
      assert.ok(executablePath, 'нужен локальный Chromium: COMPOSER_TEST_CHROME');
      const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'samaya-central-gate-'));
      const browser = await puppeteer.launch({ executablePath, headless: true, userDataDir: profile,
        args: ['--disable-background-networking', '--disable-component-update', '--no-first-run'] });
      const liveAction = async page => {
        if (transport === 'type') return ig.typeText('MANUAL_ONLY', true, live());
        const box = await page.$eval('#send', el => {
          const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
        });
        return ig.clickAt(box.x, box.y, live());
      };
      try {
        const page = await fixture(browser, kind);
        await page.evaluate(() => { window.failCleanup = true; });
        assert.deepEqual(await ig.sendToThread('123', 'FORBIDDEN_ASSISTANT', { beforeSend: async () => false }), { ok: false, blocked: true });
        assert.equal(await read(page), 'FORBIDDEN_ASSISTANT');
        const history = await page.evaluate(() => window.actions);
        await assert.rejects(liveAction(page), /поле ввода небезопасно/);
        assert.equal(await read(page), 'FORBIDDEN_ASSISTANT');
        assert.deepEqual(await page.evaluate(() => window.actions), history, 'нет новых клавиш, input или DOM send.click');
        assert.deepEqual(await page.evaluate(() => window.sent), []);
        assert.ok((await ig.screenshot()).length > 0);
        const replacement = await fixture(browser, kind);
        await replacement.focus('textarea, [contenteditable]');
        if (transport === 'click') await ig.typeText('MANUAL_ONLY', false, live());
        await liveAction(replacement);
        assert.deepEqual(await replacement.evaluate(() => window.sent), ['MANUAL_ONLY']);
        ig.page = page;
        await assert.rejects(liveAction(page), /поле ввода небезопасно/);
      } finally {
        ig.page = null; ig.isReady = false;
        await browser.close(); fs.rmSync(profile, { recursive: true, force: true });
      }
    });
  }
  test(`offline Chromium ${kind}: blocked → manual → auto, чужой draft, fail-closed`, { timeout: 90000 }, async () => {
    assert.ok(executablePath, 'нужен локальный Chromium: COMPOSER_TEST_CHROME');
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'samaya-composer-chrome-'));
    const browser = await puppeteer.launch({ executablePath, headless: true, userDataDir: profile,
      args: ['--disable-background-networking', '--disable-component-update', '--no-first-run'] });
    try {
      const page = await fixture(browser, kind);
      assert.deepEqual(await ig.sendToThread('123', 'FORBIDDEN_ASSISTANT', { beforeSend: async () => false }), { ok: false, blocked: true });
      assert.equal(await read(page), '');
      assert.equal(await page.evaluate(() => window.deletions), 1, 'реальная клавиша Backspace прошла в DOM');
      testMode = true;
      assert.deepEqual(await ig.sendToThread('123', 'NO_HOOK_AUTO'), { ok: false, blocked: true });
      assert.equal(await read(page), '');
      assert.deepEqual(await ig.typeText('NO_CAPABILITY', true), { ok: false, blocked: true });
      await ig.sendToThread('123', 'MANUAL_ONLY', manual());
      testMode = false;
      await ig.sendToThread('123', 'ALLOWED_AUTO', { beforeSend: async () => true });
      assert.deepEqual(await page.evaluate(() => window.sent), ['MANUAL_ONLY', 'ALLOWED_AUTO']);
      // Реальный SPA-переход при ожидании guard не должен использовать
      // разрешённый target 123 для Enter в 123456 на том же DOM editor.
      assert.deepEqual(await ig.sendToThread('123', 'WRONG_RECIPIENT', { beforeSend: async () => {
        await page.evaluate(() => history.replaceState(null, '', '/direct/t/123456/'));
        return true;
      } }), { ok: false, blocked: true });
      assert.equal(await read(page), '');
      assert.deepEqual(await page.evaluate(() => window.sent), ['MANUAL_ONLY', 'ALLOWED_AUTO']);
      await page.evaluate(() => history.replaceState(null, '', '/direct/t/123/'));
      await page.$eval('textarea, [contenteditable]', el => {
        if (el.tagName === 'TEXTAREA') el.value = 'MANUAL_DRAFT'; else el.textContent = 'MANUAL_DRAFT';
      });
      assert.deepEqual(await ig.sendToThread('123', 'AUTO', { beforeSend: async () => true }), { ok: false, blocked: true });
      assert.equal(await read(page), 'MANUAL_DRAFT');
      await page.$eval('textarea, [contenteditable]', el => {
        if (el.tagName === 'TEXTAREA') el.value = ''; else el.textContent = '';
      });
      await page.evaluate(() => { window.failCleanup = true; });
      assert.deepEqual(await ig.sendToThread('123', 'FORBIDDEN_AGAIN', { beforeSend: async () => false }), { ok: false, blocked: true });
      assert.equal(await read(page), 'FORBIDDEN_AGAIN', 'DOM отверг удаление без ошибки Puppeteer');
      for (const opts of [{}, { beforeSend: async () => true }]) {
        await assert.rejects(ig.sendToThread('123', 'MUST_NOT_APPEND', opts), /поле ввода небезопасно/);
      }
      assert.equal(await read(page), 'FORBIDDEN_AGAIN');
      assert.deepEqual(await page.evaluate(() => window.sent), ['MANUAL_ONLY', 'ALLOWED_AUTO']);
      const replacement = await fixture(browser, kind);
      await ig.sendToThread('123', 'SAFE_NEW_PAGE', manual());
      assert.deepEqual(await replacement.evaluate(() => window.sent), ['SAFE_NEW_PAGE']);
    } finally {
      testMode = false;
      ig.page = null; ig.isReady = false;
      await browser.close();
      fs.rmSync(profile, { recursive: true, force: true });
    }
  });
}
