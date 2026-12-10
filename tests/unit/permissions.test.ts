import { describe, expect, it } from 'vitest';
import { hasPermission } from '../../lib/auth/permissions';

describe('role permissions', () => {
  it('keeps cashiers out of refunds and stock changes', () => {
    expect(hasPermission('cashier', 'sales.create')).toBe(true);
    expect(hasPermission('cashier', 'cash.drawer.move')).toBe(true);
    expect(hasPermission('cashier', 'sales.refund')).toBe(false);
    expect(hasPermission('cashier', 'inventory.adjust')).toBe(false);
    expect(hasPermission('cashier', 'inventory.transfer')).toBe(false);
    expect(hasPermission('cashier', 'customers.payment')).toBe(true);
    expect(hasPermission('cashier', 'suppliers.payment')).toBe(false);
  });

  it('keeps managers out of user, settings, and backup administration', () => {
    expect(hasPermission('manager', 'inventory.transfer')).toBe(true);
    expect(hasPermission('owner', 'inventory.transfer')).toBe(true);
    expect(hasPermission('owner', 'users.manage')).toBe(true);
    expect(hasPermission('manager', 'users.manage')).toBe(false);
    expect(hasPermission('manager', 'settings.manage')).toBe(false);
    expect(hasPermission('manager', 'backup.manage')).toBe(false);
    expect(hasPermission('owner', 'devices.manage')).toBe(true);
    expect(hasPermission('manager', 'devices.manage')).toBe(false);
  });
});
