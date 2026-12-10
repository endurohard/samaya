export function sortJournalBookings(items, order = 'starts_at') {
  const stamp = (item) => Date.parse(item[order] || item.created_at || item.starts_at) || 0;
  return [...items].sort((a, b) => (order === 'starts_at' ? 1 : -1) * (stamp(a) - stamp(b))
    || String(a.id).localeCompare(String(b.id)));
}

export function bookingSlotTimes(items, timezone = 'Europe/Moscow') {
  const format = new Intl.DateTimeFormat('en-GB', { timeZone: timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  return [...new Set(items.filter((item) => Number.isFinite(Date.parse(item.starts_at)))
    .map((item) => format.format(new Date(item.starts_at)))
    .filter((time) => Number(time.slice(-2)) % 5 === 0))].sort();
}

export function bookingServiceRows(booking) {
  const services = booking.services || [];
  const total = services.reduce((sum, service) => sum + Number(service.price || 0), 0);
  const discount = Math.min(total, Math.max(0, Number(booking.discount_amount || 0)));
  return services.map((service) => ({ service_id: service.service_id, price: Number(service.price),
    duration: service.duration_minutes, manager_id: service.manager_id || '',
    discountPct: total ? discount / total * 100 : 0 }));
}

export function bookingDuration(minutes) {
  const total = Math.max(0, Math.round(Number(minutes) || 0));
  const hours = Math.floor(total / 60);
  const rest = total % 60;
  return [hours ? `${hours}ч` : '', rest || !hours ? `${rest}мин` : ''].filter(Boolean).join(' ');
}

export function canBackdateBooking(claims = {}) {
  if (claims.role === 'owner') return true;
  return ['admin', 'master'].includes(claims.role)
    && claims.permissions?.['bookings.add'] === true
    && claims.permissions?.['bookings.backdate'] === true;
}

export function bookingTimeIsPast(date, time, now = Date.now()) {
  // Журнал и payload используют московское настенное время, не TZ браузера.
  return !!date && !!time && Date.parse(`${date}T${time}:00+03:00`) <= now;
}
