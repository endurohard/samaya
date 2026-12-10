import { describe, it, expect } from 'vitest';
import { PERMISSION_MODULES, roleDefaults, effectivePermissions } from '../permissions';

describe('отдельное право добавлять записи задним числом', () => {
  it('показывается в каталоге настроек сотрудника', () => {
    expect(PERMISSION_MODULES.find(m => m.key === 'bookings')?.actions)
      .toContainEqual({ key: 'backdate', label: 'Добавлять записи задним числом' });
  });
  it.each(['admin', 'master', 'client', 'unknown'])('%s не получает право по умолчанию', role => {
    expect(roleDefaults(role)['bookings.backdate']).toBe(false);
  });
  it.each(['admin', 'master'])('%s может получить и потерять персональное право независимо от add/edit', role => {
    expect(effectivePermissions(role, { 'bookings.backdate': true })['bookings.backdate']).toBe(true);
    expect(effectivePermissions(role, { 'bookings.backdate': false })['bookings.backdate']).toBe(false);
    expect(effectivePermissions(role, { 'bookings.backdate': true, 'bookings.add': false })['bookings.add']).toBe(false);
  });
  it('owner сохраняет полный bypass', () => {
    expect(effectivePermissions('owner', { 'bookings.backdate': false })['bookings.backdate']).toBe(true);
  });
});
