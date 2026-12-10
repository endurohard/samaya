import test from 'node:test';
import assert from 'node:assert/strict';
import * as bookingUi from '../src/modules/booking-ui.js';
const { canBackdateBooking, bookingTimeIsPast } = bookingUi;
test('backdate — только отдельный claim плюс роль и создание, owner bypass сохранён', () => {
  assert.equal(canBackdateBooking({role:'owner'}), true);
  for(const role of ['admin','master']) {
    assert.equal(canBackdateBooking({role, permissions:{'bookings.add':true,'bookings.edit':true}}), false);
    assert.equal(canBackdateBooking({role, permissions:{'bookings.add':true,'bookings.backdate':true}}), true);
    assert.equal(canBackdateBooking({role, permissions:{'bookings.add':false,'bookings.backdate':true}}), false);
  }
  for(const role of ['client','unknown']) assert.equal(canBackdateBooking({role,permissions:{'bookings.add':true,'bookings.backdate':true}}),false);
});
test('причина прошлого времени считается в Москве, не TZ браузера', () => {
  const now=Date.parse('2026-12-09T15:30:00Z');
  assert.equal(bookingTimeIsPast('2026-12-09','11:00',now),true);
  assert.equal(bookingTimeIsPast('2026-12-09','18:30',now),true);
  assert.equal(bookingTimeIsPast('2026-12-09','18:35',now),false);
  assert.equal(bookingTimeIsPast('2026-12-10','11:00',now),false);
});
