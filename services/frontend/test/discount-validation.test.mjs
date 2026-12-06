import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const app=readFileSync(new URL('../src/app.js',import.meta.url),'utf8');
test('процент сохранённой абсолютной скидки не ограничен шагом, запрещающим сохранение',()=>{
 const input=app.match(/<input class="bk-svc-disc-pct"[^>]+>/)?.[0];
 assert.ok(input);
 assert.match(input,/step="any"/);
});
