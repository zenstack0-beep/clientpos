import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getDatabase } from '@/lib/database/client';
import { initializeFirstWorkspace } from '@/lib/auth/initial-workspace';
import { matchesEnvironmentOwnerCredentials, readEnvironmentOwnerCredentials } from '@/lib/auth/environment-owner';
import { authAllowed, rateLimitIdentity } from '@/lib/security/rate-limit';
import { passwordMatches } from '@/lib/security/password';
import { writeSession } from '@/lib/security/session';
import { POST } from '@/app/api/auth/login/route';

vi.mock('@/lib/database/client', () => ({ getDatabase: vi.fn() }));
vi.mock('@/lib/auth/initial-workspace', () => ({ initializeFirstWorkspace: vi.fn() }));
vi.mock('@/lib/auth/environment-owner', () => ({
  matchesEnvironmentOwnerCredentials: vi.fn(),
  readEnvironmentOwnerCredentials: vi.fn()
}));
vi.mock('@/lib/security/rate-limit', () => ({ authAllowed: vi.fn(), rateLimitIdentity: vi.fn() }));
vi.mock('@/lib/security/password', () => ({ passwordHash: vi.fn(async () => 'dummy-hash'), passwordMatches: vi.fn() }));
vi.mock('@/lib/security/session', () => ({ writeSession: vi.fn() }));

const credentials = { username: 'admin@gmail.com', password: 'A-private-bootstrap-password' };
const configured = { ...credentials, name: 'Super Admin' };
const owner = {
  id: 'owner-1', username: credentials.username, usernameNormalized: credentials.username, name: 'Super Admin',
  role: 'owner' as const, active: true as const, hash: 'scrypt$stored-hash', sessionVersion: 0,
  createdAt: new Date('2026-12-11T00:00:00.000Z'), updatedAt: new Date('2026-12-11T00:00:00.000Z')
};

function setupDatabase(users: Array<Record<string, unknown> | null>) {
  const findOne = vi.fn(async () => users.shift() || null);
  const database = { collection: vi.fn(() => ({ findOne })) };
  vi.mocked(getDatabase).mockResolvedValue(database as never);
  return { database, findOne };
}

function loginRequest(overrides: Partial<typeof credentials> = {}) {
  return new Request('https://bluewater.example/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...credentials, ...overrides })
  });
}

describe('POST /api/auth/login', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(authAllowed).mockResolvedValue(true);
    vi.mocked(rateLimitIdentity).mockReturnValue('identity-hash');
    vi.mocked(readEnvironmentOwnerCredentials).mockReturnValue(configured);
    vi.mocked(matchesEnvironmentOwnerCredentials).mockReturnValue(true);
    vi.mocked(passwordMatches).mockResolvedValue(true);
    vi.mocked(writeSession).mockResolvedValue(undefined);
  });

  it('creates the initial owner from matching server variables on a pristine database and signs in', async () => {
    const { database, findOne } = setupDatabase([null]);
    vi.mocked(initializeFirstWorkspace).mockResolvedValue(owner);

    const response = await POST(loginRequest());
    const result = await response.json();

    expect(response.status).toBe(200);
    expect(result.user).toEqual({ id: 'owner-1', username: credentials.username, name: 'Super Admin', role: 'owner' });
    expect(initializeFirstWorkspace).toHaveBeenCalledWith(database, {
      name: 'Super Admin', username: 'admin@gmail.com', password: credentials.password, businessName: 'Blue Water Aquarium'
    });
    expect(findOne).toHaveBeenCalledTimes(1);
    expect(writeSession).toHaveBeenCalledWith(owner);
  });

  it('uses the stored password hash for existing accounts and never resets it from environment variables', async () => {
    const existing = { ...owner, id: 'existing-owner', hash: 'existing-hash' };
    setupDatabase([existing]);
    vi.mocked(passwordMatches).mockResolvedValue(false);

    const response = await POST(loginRequest());

    expect(response.status).toBe(401);
    expect(initializeFirstWorkspace).not.toHaveBeenCalled();
    expect(passwordMatches).toHaveBeenCalledWith(credentials.password, 'existing-hash');
    expect(writeSession).not.toHaveBeenCalled();
  });

  it('does not initialize a workspace when submitted credentials do not match the configured pair', async () => {
    setupDatabase([null]);
    vi.mocked(matchesEnvironmentOwnerCredentials).mockReturnValue(false);
    vi.mocked(passwordMatches).mockResolvedValue(false);

    const response = await POST(loginRequest());

    expect(response.status).toBe(401);
    expect(initializeFirstWorkspace).not.toHaveBeenCalled();
    expect(writeSession).not.toHaveBeenCalled();
  });

  it('does not create an owner if the workspace initializer detects prior data', async () => {
    setupDatabase([null, null]);
    vi.mocked(initializeFirstWorkspace).mockResolvedValue(null);
    vi.mocked(passwordMatches).mockResolvedValue(false);

    const response = await POST(loginRequest());

    expect(response.status).toBe(401);
    expect(initializeFirstWorkspace).toHaveBeenCalledOnce();
    expect(writeSession).not.toHaveBeenCalled();
  });
});
