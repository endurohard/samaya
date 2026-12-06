import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const html=readFileSync(new URL('../src/index.html',import.meta.url),'utf8');
const app=readFileSync(new URL('../src/app.js',import.meta.url),'utf8');
test('расходы редактируются с историей, город расписания передаётся отдельно',()=>{
 for(const id of ['schCity','schEditCity','finHistoryList','finHistoryMore']) assert.ok(html.includes(`id="${id}"`),id);
 assert.ok(app.includes('async function openExpenseEditor('));
 assert.ok(app.includes('async function loadFinanceHistory('));
 assert.ok(app.includes("md.classList.add('booking-inline-topup')"));
 assert.ok(app.includes('duration_overrides=${encodeURIComponent(JSON.stringify(durations))}'));
 assert.ok(app.includes("city: it.city ?? null"));
 assert.ok(app.includes('refund_to_balance: true'));
 assert.ok(app.includes('Остаток будет возвращён на баланс клиента'));
 assert.ok(app.includes('data-expense-edit'));
 assert.ok(app.includes('async function loadFinanceHistory('));
 assert.ok(app.includes("md.classList.add('booking-inline-topup')"));
});
