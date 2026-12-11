import { describe, expect, it } from 'vitest';
import { matchesEnvironmentOwnerCredentials, readEnvironmentOwnerCredentials } from '@/lib/auth/environment-owner';

const validEnvironment = {
  AUTH_SECRET: 's'.repeat(48),
  BW_INITIAL_ADMIN_USERNAME: ' Admin@Gmail.com ',
  BW_INITIAL_ADMIN_PASSWORD: 'A-private-bootstrap-password',
  BW_INITIAL_ADMIN_NAME: ' Blue Water Owner '
} as unknown as NodeJS.ProcessEnv;

describe('environment-configured first owner', () => {
  it('normalizes the username and owner name without changing the password', () => {
    expect(readEnvironmentOwnerCredentials(validEnvironment)).toEqual({
      username: 'admin@gmail.com', password: 'A-private-bootstrap-password', name: 'Blue Water Owner'
    });
  });

  it('disables bootstrap when either credential or secure session configuration is missing', () => {
    expect(readEnvironmentOwnerCredentials({ ...validEnvironment, BW_INITIAL_ADMIN_PASSWORD: '' })).toBeNull();
    expect(readEnvironmentOwnerCredentials({ ...validEnvironment, BW_INITIAL_ADMIN_USERNAME: '' })).toBeNull();
    expect(readEnvironmentOwnerCredentials({ ...validEnvironment, AUTH_SECRET: 'short' })).toBeNull();
    expect(readEnvironmentOwnerCredentials({ ...validEnvironment, BW_INITIAL_ADMIN_PASSWORD: 'too-short' })).toBeNull();
    expect(readEnvironmentOwnerCredentials({ ...validEnvironment, BW_INITIAL_ADMIN_USERNAME: 'not a username' })).toBeNull();
  });

  it('matches only the configured normalized username and exact password', () => {
    const configured = readEnvironmentOwnerCredentials(validEnvironment)!;
    expect(matchesEnvironmentOwnerCredentials({ username: 'admin@gmail.com', password: configured.password }, configured)).toBe(true);
    expect(matchesEnvironmentOwnerCredentials({ username: 'other@gmail.com', password: configured.password }, configured)).toBe(false);
    expect(matchesEnvironmentOwnerCredentials({ username: 'admin@gmail.com', password: `${configured.password}!` }, configured)).toBe(false);
  });
});
