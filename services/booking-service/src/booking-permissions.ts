import type { AccessPayload } from './jwt';

// Старые JWT без нового бита не дают права задним числом. Роли клиента и
// неизвестные роли не становятся сотрудниками даже при наличии claims прав.
export function canBackdateBooking(auth: AccessPayload | undefined): boolean {
  if (!auth) return false;
  if (auth.role === 'owner') return true;
  return ['admin', 'master'].includes(auth.role) && auth.permissions?.['bookings.backdate'] === true;
}
