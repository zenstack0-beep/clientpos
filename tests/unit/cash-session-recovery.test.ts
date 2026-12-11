import { describe, expect, it } from 'vitest';
import type { ClientSession, Db } from 'mongodb';
import { findOpenCashSession, reassignCashSessionDevice } from '../../modules/accounting/cash-sessions';

type State = {
  sessions: Array<Record<string, unknown>>;
  devices: Array<Record<string, unknown>>;
  events: Array<Record<string, unknown>>;
};

function matches(row: Record<string, unknown>, filter: Record<string, unknown>) {
  return Object.entries(filter).every(([key, value]) => {
    if (value && typeof value === 'object' && '$exists' in value) return (key in row) === Boolean((value as { $exists: boolean }).$exists);
    return row[key] === value;
  });
}

function fakeDatabase(state: State) {
  return {
    collection(name: string) {
      const rows = name === 'cash_sessions' ? state.sessions : name === 'sync_devices' ? state.devices : state.events;
      return {
        async findOne(filter: Record<string, unknown>) { return rows.find(row => matches(row, filter)) || null; },
        async updateOne(filter: Record<string, unknown>, update: { $set: Record<string, unknown> }) {
          const row = rows.find(candidate => matches(candidate, filter));
          if (!row) return { matchedCount: 0 };
          Object.assign(row, update.$set);
          return { matchedCount: 1 };
        },
        async insertOne(row: Record<string, unknown>) {
          if (rows.some(candidate => candidate._id === row._id)) throw Object.assign(new Error('duplicate key'), { code: 11000 });
          rows.push(row);
          return { insertedId: row._id };
        }
      };
    }
  } as unknown as Db;
}

const actor = { id: 'owner-1', name: 'Owner', role: 'owner' };
const request = { eventId: 'event-1', sessionId: 'session-1', deviceId: 'device-new', reason: 'Cashier browser replaced' };

function state(): State {
  return {
    sessions: [{ id: 'session-1', cashierUserId: 'cashier-1', divisionId: 'aquarium-shop', status: 'open', deviceId: 'device-old', cashSales: '18.00', cashPayments: '0.00' }],
    devices: [
      { _id: 'device-old', userId: 'cashier-1', label: 'Old browser', active: false },
      { _id: 'device-new', userId: 'cashier-1', label: 'Replacement browser', active: true },
      { _id: 'other-cashier-device', userId: 'cashier-2', label: 'Other cashier browser', active: true }
    ],
    events: []
  };
}

describe('cash-session browser recovery', () => {
  it('reassigns an open session to an active browser registered to the same cashier and preserves its totals', async () => {
    const data = state();
    const result = await reassignCashSessionDevice(fakeDatabase(data), {} as ClientSession, actor, request);

    expect(result).toMatchObject({ eventId: request.eventId, sessionId: request.sessionId, deviceId: request.deviceId, deviceLabel: 'Replacement browser', duplicate: false });
    expect(data.sessions[0]).toMatchObject({ deviceId: request.deviceId, cashSales: '18.00', cashPayments: '0.00' });
    expect(data.events).toHaveLength(1);
    expect(data.events[0]).toMatchObject({ _id: request.eventId, previousDeviceId: 'device-old', newDeviceId: request.deviceId, actorUserId: actor.id, reason: request.reason });
  });

  it('makes a repeated request idempotent and rejects reuse with changed details', async () => {
    const data = state();
    const database = fakeDatabase(data);
    await reassignCashSessionDevice(database, {} as ClientSession, actor, request);
    const replay = await reassignCashSessionDevice(database, {} as ClientSession, actor, request);
    expect(replay.duplicate).toBe(true);
    await expect(reassignCashSessionDevice(database, {} as ClientSession, actor, { ...request, reason: 'Different reason' })).rejects.toThrow('CASH_SESSION_ASSIGNMENT_ID_CONFLICT');
    expect(data.events).toHaveLength(1);
  });

  it('rejects inactive or other-cashier browsers and closed sessions', async () => {
    const data = state();
    const database = fakeDatabase(data);
    await expect(reassignCashSessionDevice(database, {} as ClientSession, actor, { ...request, deviceId: 'device-old' })).rejects.toThrow('CASH_SESSION_TARGET_DEVICE_UNAVAILABLE');
    await expect(reassignCashSessionDevice(database, {} as ClientSession, actor, { ...request, deviceId: 'other-cashier-device' })).rejects.toThrow('CASH_SESSION_TARGET_DEVICE_UNAVAILABLE');
    data.sessions[0].status = 'closed';
    await expect(reassignCashSessionDevice(database, {} as ClientSession, actor, request)).rejects.toThrow('CASH_SESSION_UNAVAILABLE');
  });
});

describe('cashier continuing their own counter', () => {
  const cashier = { id: 'cashier-1', name: 'Cashier', role: 'cashier', deviceId: 'device-new' };
  const resume = { ...request, reason: 'Cashier continued the open counter in this browser', resume: { expectedAssignment: null } };

  it('retains the same open session and cash totals, audits the cashier and prevents old-browser cash writes', async () => {
    const data = state();
    const before = structuredClone(data.sessions[0]);
    const database = fakeDatabase(data);
    const result = await reassignCashSessionDevice(database, {} as ClientSession, cashier, resume);
    expect(result).toMatchObject({ sessionId: 'session-1', deviceId: 'device-new', duplicate: false });
    const { deviceId, updatedAt, browserAssignmentEventId, ...retained } = data.sessions[0];
    expect({ ...retained, deviceId: before.deviceId }).toEqual(before);
    expect(deviceId).toBe('device-new');
    expect(updatedAt).toBeInstanceOf(Date);
    expect(browserAssignmentEventId).toBe(request.eventId);
    expect(data.events[0]).toMatchObject({ actorUserId: cashier.id, cashierUserId: cashier.id, previousDeviceId: 'device-old', newDeviceId: 'device-new' });
    await expect(findOpenCashSession(database, {} as ClientSession, cashier.id, 'session-1', 'aquarium-shop', 'device-old')).rejects.toThrow('CASH_SESSION_DEVICE_MISMATCH');
    await expect(findOpenCashSession(database, {} as ClientSession, cashier.id, 'session-1', 'aquarium-shop', 'device-new')).resolves.toMatchObject({ id: 'session-1', deviceId: 'device-new' });
  });

  it('does not allow another cashier or a different target browser to resume this drawer', async () => {
    const data = state();
    const database = fakeDatabase(data);
    await expect(reassignCashSessionDevice(database, {} as ClientSession, { ...cashier, id: 'cashier-2' }, resume)).rejects.toThrow('CASH_SESSION_UNAVAILABLE');
    await expect(reassignCashSessionDevice(database, {} as ClientSession, cashier, { ...resume, deviceId: 'other-cashier-device' })).rejects.toThrow('CASH_SESSION_TARGET_DEVICE_UNAVAILABLE');
    expect(data.events).toHaveLength(0);
    expect(data.sessions[0].deviceId).toBe('device-old');
  });

  it('rejects stale confirmation and does not duplicate successful moves or change an already-current drawer', async () => {
    const data = state();
    const database = fakeDatabase(data);
    data.sessions[0].browserAssignmentEventId = 'newer-owner-action';
    await expect(reassignCashSessionDevice(database, {} as ClientSession, cashier, resume)).rejects.toThrow('CASH_SESSION_ASSIGNMENT_CHANGED');
    const fresh = { ...resume, resume: { expectedAssignment: 'newer-owner-action' } };
    await reassignCashSessionDevice(database, {} as ClientSession, cashier, fresh);
    await expect(reassignCashSessionDevice(database, {} as ClientSession, cashier, fresh)).resolves.toMatchObject({ duplicate: true });
    await expect(reassignCashSessionDevice(database, {} as ClientSession, cashier, { ...fresh, eventId: 'retry-as-new-id' })).resolves.toMatchObject({ duplicate: true });
    expect(data.events).toHaveLength(1);
  });
});
