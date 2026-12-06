import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const html = readFileSync(new URL('../src/index.html', import.meta.url), 'utf8');
const app = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');

test('карточка предлагает только select свободных стартов, журнал содержит мобильные контролы', () => {
  assert.match(html, /<select id="bTime"[^>]*required/);
  for (const id of ['journalDateStrip', 'journalMobileModes', 'journalCity', 'journalSort', 'bCity', 'mobileBottomNav', 'journalFab']) {
    assert.ok(html.includes(`id="${id}"`), `нет ${id}`);
  }
  assert.match(app, /sortJournalBookings\(filtered/);
  assert.ok(!app.includes('if (q.length < 2) { closeClientSuggest(); return; }'));
  const journalActions = app.slice(app.indexOf("els.journalList.querySelectorAll('button[data-action]')"), app.indexOf('function renderJournalCharts'));
  assert.ok(!journalActions.includes('confirm('));
});
