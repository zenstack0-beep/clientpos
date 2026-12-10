import { describe, expect, it } from 'vitest';
import { passwordHash, passwordMatches } from '../../lib/security/password';

describe('password hashing', () => {
  it('stores a salted scrypt hash and verifies only the same password', async () => {
    const stored = await passwordHash('sample-password-for-test');
    expect(stored).toMatch(/^scrypt\$[a-f0-9]{32}\$[a-f0-9]{128}$/);
    expect(await passwordMatches('sample-password-for-test', stored)).toBe(true);
    expect(await passwordMatches('different-password', stored)).toBe(false);
  });
});
