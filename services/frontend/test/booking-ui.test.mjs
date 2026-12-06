import test from 'node:test';
import assert from 'node:assert/strict';

// Чистые функции проверяют поведение без запуска всей админки и доступа к данным.
const ui = await import('../src/modules/booking-ui.js').catch(() => ({}));
test('список сортируется по началу либо последнему изменению без мутации', () => {
  assert.equal(typeof ui.sortJournalBookings, 'function');
  const items = [
    { id: 'a', starts_at: '2026-12-06T11:00:00+03:00', updated_at: '2026-12-06T08:00:00+03:00' },
    { id: 'b', starts_at: '2026-12-06T10:00:00+03:00', updated_at: '2026-12-06T09:00:00+03:00' },
  ];
  assert.deepEqual(ui.sortJournalBookings(items, 'starts_at').map(x => x.id), ['b', 'a']);
  assert.deepEqual(ui.sortJournalBookings(items, 'updated_at').map(x => x.id), ['b', 'a']);
  assert.equal(items[0].id, 'a');
});
test('слоты — только пятиминутные старты в часовом поясе клиники, без дублей', () => {
  assert.equal(typeof ui.bookingSlotTimes, 'function');
  assert.deepEqual(ui.bookingSlotTimes([
    { starts_at: '2026-12-06T07:00:00Z' },
    { starts_at: '2026-12-06T07:05:00Z' },
    { starts_at: '2026-12-06T07:03:00Z' },
    { starts_at: '2026-12-06T07:00:00Z' },
  ], 'Europe/Moscow'), ['10:00', '10:05']);
});
test('длительность записи отображается 1ч 20мин', () => {
  assert.equal(typeof ui.bookingDuration, 'function');
  assert.equal(ui.bookingDuration(80), '1ч 20мин');
  assert.equal(ui.bookingDuration(60), '1ч');
  assert.equal(ui.bookingDuration(5), '5мин');
});
