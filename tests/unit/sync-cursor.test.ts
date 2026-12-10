import { beforeAll, describe, expect, it } from 'vitest';
import { Timestamp } from 'mongodb';
import { decodeSyncCursor, encodeSyncCursor } from '../../modules/synchronization/cursor';

const context = { purpose: 'pull' as const, userId: '8d5d812c-e4a3-4329-bd00-26af49edc87f', role: 'cashier', deviceId: '68aafdda-10d7-4f13-a312-67098d631d68' };

beforeAll(() => { process.env.AUTH_SECRET = 'test-auth-secret-for-blue-water-sync-cursors-32-chars'; });

describe('signed synchronization cursors', () => {
  it('round trips a BSON watermark and binds it to the authenticated user, role, and device', () => {
    const token = encodeSyncCursor({ ...context, watermark: new Timestamp({ t: 1_800_000_000, i: 4 }), resumeToken: { _data: 'opaque-resume-token' } });
    const decoded = decodeSyncCursor(token, context);
    expect(decoded.purpose).toBe('pull');
    if (decoded.purpose !== 'pull') throw new Error('Expected pull cursor.');
    expect(decoded.watermark.t).toBe(1_800_000_000);
    expect(decoded.resumeToken).toEqual({ _data: 'opaque-resume-token' });
  });

  it('rejects a changed user, role, device, or signature', () => {
    const token = encodeSyncCursor({ ...context, watermark: new Timestamp({ t: 1_800_000_000, i: 4 }) });
    expect(() => decodeSyncCursor(token, { ...context, userId: 'b1b5fb0c-7d0f-454c-9f8c-c66f92301f2a' })).toThrow('CURSOR_CONTEXT_CHANGED');
    expect(() => decodeSyncCursor(token, { ...context, role: 'manager' })).toThrow('CURSOR_CONTEXT_CHANGED');
    expect(() => decodeSyncCursor(token, { ...context, deviceId: 'b1b5fb0c-7d0f-454c-9f8c-c66f92301f2a' })).toThrow('CURSOR_CONTEXT_CHANGED');
    const [body, signature] = token.split('.');
    const tampered = `${body}.${signature[0] === 'A' ? 'B' : 'A'}${signature.slice(1)}`;
    expect(() => decodeSyncCursor(tampered, context)).toThrow('CURSOR_INVALID');
  });
});
