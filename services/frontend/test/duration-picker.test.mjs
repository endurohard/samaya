import test from 'node:test';
import assert from 'node:assert/strict';
const picker=await import('../src/modules/duration-picker.js').catch(()=>({}));
test('варианты длительности: только шаг 5 и предел конкретного поля',()=>{
 assert.equal(typeof picker.durationOptions,'function');
 assert.deepEqual(picker.durationOptions(20),[5,10,15,20]);
 assert.equal(picker.durationOptions(480).length,96);
 assert.equal(picker.durationOptions(1440).length,288);
 assert.equal(picker.durationOptions(83).at(-1),80);
});
