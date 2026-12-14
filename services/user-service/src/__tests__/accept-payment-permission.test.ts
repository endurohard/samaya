import { describe, expect, it } from 'vitest';
import { allPermissionKeys, effectivePermissions, roleDefaults, PERMISSION_MODULES } from '../permissions';
describe('Право проведения записи', () => {
  it('каталог содержит точный ASCII ключ и подпись', () => {
    expect(allPermissionKeys()).toContain('bookings.accept_payment');
    expect(PERMISSION_MODULES.find((m) => m.key === 'bookings')?.actions).toContainEqual({ key: 'accept_payment', label: 'Принимать оплату записи' });
  });
  it.each(['admin', 'master', 'client', 'unknown'])('%s не получает право автоматически', (role) => {
    expect(roleDefaults(role)['bookings.accept_payment']).toBe(false);
    expect(effectivePermissions(role, {})['bookings.accept_payment']).toBe(false);
    expect(effectivePermissions(role, { 'bookings.accept_payment': true })['bookings.accept_payment']).toBe(true);
  });
  it('owner всегда имеет право', () => expect(effectivePermissions('owner', { 'bookings.accept_payment': false })['bookings.accept_payment']).toBe(true));
});
