import { describe, expect, it } from 'vitest';
import { loginSchema, setupSchema, userCreateSchema, userUpdateSchema, usernameSchema } from '../../lib/validation/auth';

describe('authentication validation', () => {
  it('normalizes usernames and rejects unsupported characters', () => {
    expect(usernameSchema.parse('  Shop.Owner  ')).toBe('shop.owner');
    expect(usernameSchema.parse(' Admin@Gmail.com ')).toBe('admin@gmail.com');
    expect(usernameSchema.safeParse('shop owner').success).toBe(false);
    expect(usernameSchema.safeParse('admin@localhost').success).toBe(false);
  });

  it('requires a strong password for initial setup', () => {
    const base = { setupToken: 'x'.repeat(32), businessName: 'Blue Water Aquarium', ownerName: 'Shop Owner', username: 'owner', password: 'short' };
    expect(setupSchema.safeParse(base).success).toBe(false);
    expect(setupSchema.safeParse({ ...base, password: 'a-long-initial-password' }).success).toBe(true);
  });

  it('rejects unexpected login fields', () => {
    expect(loginSchema.safeParse({ username: 'owner', password: 'secret', role: 'owner' }).success).toBe(false);
  });

  it('validates staff creation and requires a real access change', () => {
    expect(userCreateSchema.parse({ name: 'Shop Cashier', username: ' CASHIER ', password: 'a-long-staff-password', role: 'cashier' }).username).toBe('cashier');
    expect(userCreateSchema.safeParse({ name: 'Short', username: 'cashier', password: 'short', role: 'cashier' }).success).toBe(false);
    expect(userUpdateSchema.safeParse({}).success).toBe(false);
    expect(userUpdateSchema.safeParse({ active: false }).success).toBe(true);
    expect(userUpdateSchema.safeParse({ role: 'administrator' }).success).toBe(false);
  });
});
