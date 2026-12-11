import { describe, expect, it } from 'vitest';
import { isActiveSyncDevice } from '@/modules/synchronization/devices';
import { hasPermission } from '@/lib/auth/permissions';
import { syncDeviceStorageKey } from '@/lib/offline/sync-client';

describe('sync device authorization', () => {
  it('allows only an active device owned by the signed-in user', () => {
    expect(isActiveSyncDevice({ userId: 'user-a', active: true }, 'user-a')).toBe(true);
    expect(isActiveSyncDevice({ userId: 'user-a', active: false }, 'user-a')).toBe(false);
    expect(isActiveSyncDevice({ userId: 'user-b', active: true }, 'user-a')).toBe(false);
    expect(isActiveSyncDevice(null, 'user-a')).toBe(false);
  });

  it('restricts device administration to the owner role', () => {
    expect(hasPermission('owner', 'devices.manage')).toBe(true);
    expect(hasPermission('manager', 'devices.manage')).toBe(false);
    expect(hasPermission('cashier', 'devices.manage')).toBe(false);
  });

  it('keeps browser device IDs separate for each signed-in account', () => {
    expect(syncDeviceStorageKey('user-a')).not.toBe(syncDeviceStorageKey('user-b'));
  });
});
