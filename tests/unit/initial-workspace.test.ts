import { describe, expect, it, vi } from 'vitest';
import type { Db } from 'mongodb';
import { hasExistingWorkspaceData, initializeFirstWorkspace } from '@/lib/auth/initial-workspace';

function fakeDatabase(documents: Record<string, Record<string, unknown> | null>, names = Object.keys(documents)) {
  const collection = vi.fn((name: string) => ({
    findOne: vi.fn(async () => documents[name] || null)
  }));
  const database = {
    listCollections: vi.fn(() => ({ toArray: async () => names.map(name => ({ name })) })),
    collection
  };
  return { database: database as unknown as Db, collection };
}

describe('first workspace data guard', () => {
  it('allows empty collections and ignores authentication rate-limit records', async () => {
    const { database, collection } = fakeDatabase(
      { users: null, products: null, auth_attempts: { _id: 'recent-attempt' } },
      ['users', 'products', 'auth_attempts', 'system.views']
    );

    expect(await hasExistingWorkspaceData(database)).toBe(false);
    expect(collection).toHaveBeenCalledTimes(2);
  });

  it('detects any pre-existing user or business record', async () => {
    const { database: userDatabase } = fakeDatabase({ users: { id: 'owner-1' } });
    const { database: productDatabase } = fakeDatabase({ products: { id: 'product-1' } });

    expect(await hasExistingWorkspaceData(userDatabase)).toBe(true);
    expect(await hasExistingWorkspaceData(productDatabase)).toBe(true);
  });

  it('refuses to initialize or index a database that already contains business data', async () => {
    const { database, collection } = fakeDatabase({ products: { id: 'existing-product' } });

    const result = await initializeFirstWorkspace(database, {
      name: 'Super Admin', username: 'admin@gmail.com', password: 'A-private-bootstrap-password',
      businessName: 'Blue Water Aquarium'
    });

    expect(result).toBeNull();
    expect(collection.mock.calls.map(([name]) => name)).toEqual(['users', 'products']);
    expect(collection.mock.results[0].value).not.toHaveProperty('createIndex');
  });
});
