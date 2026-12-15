import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Decimal128, type ClientSession, type Db } from 'mongodb';
import { getAuthenticatedUser } from '@/lib/auth/current-user';
import { PATCH } from '@/app/api/customers/[customerId]/route';
import { POST as lookup } from '@/app/api/sales/customer-lookup/route';
import { createCustomerPaymentInTransaction } from '@/modules/accounting/payments';

vi.mock('@/lib/auth/current-user', () => ({ getAuthenticatedUser: vi.fn() }));
vi.mock('@/modules/accounting/ledger', () => ({ appendJournalEntry: vi.fn() }));

const id = 'e0e7c3bc-6ea7-4a41-acb0-37f26e79c6c8';
const params = { params: Promise.resolve({ customerId: id }) };
const amount = Decimal128.fromString;
const profile = { name: 'QA Customer', address: '', phone: '0771234567', email: 'Qa@example.test', type: 'retail', creditLimit: '250.00' };
const edit = { action: 'edit', revision: 1, customer: profile };

function authenticated(role = 'owner') {
  const record: Record<string, unknown> = { id, revision: 1, active: true, ...profile };
  const updateOne = vi.fn(async (filter: { revision: number }, mutation: { $set: object; $inc: { revision: number } }) => {
    if (filter.revision !== record.revision) return { matchedCount: 0 };
    Object.assign(record, mutation.$set, { revision: Number(record.revision) + mutation.$inc.revision });
    return { matchedCount: 1 };
  });
  const find = vi.fn(({ active }: { active: boolean }) => ({ toArray: async () => active === record.active ? [record] : [] }));
  const database = { collection: vi.fn((name: string) => name === 'customers' ? { updateOne, findOne: vi.fn(async () => record), find } : { findOne: vi.fn(async () => null) }) };
  vi.mocked(getAuthenticatedUser).mockResolvedValue({ user: { id: 'manager-id', role }, database } as unknown as Awaited<ReturnType<typeof getAuthenticatedUser>>);
  return { record, database, updateOne };
}

const request = (body: object) => new Request(`https://example.test/api/customers/${id}`, { method: 'PATCH', body: JSON.stringify(body) });
const lookupRequest = () => new Request('https://example.test/api/sales/customer-lookup', { method: 'POST', body: JSON.stringify({ phone: profile.phone }) });

describe('customer profile lifecycle API', () => {
  beforeEach(() => vi.clearAllMocks());

  it('edits only customer profile fields and preserves identity', async () => {
    const { record, database, updateOne } = authenticated('manager');
    expect((await PATCH(request(edit), params)).status).toBe(200);
    expect(record).toMatchObject({ id, active: true, revision: 2, normalizedName: 'qa customer', email: 'qa@example.test' });
    expect(String(record.creditLimit)).toBe('250.00');
    expect(updateOne).toHaveBeenCalledWith({ id, revision: 1 }, expect.anything());
    expect(database.collection.mock.calls).toEqual([['customers']]);
  });

  it('archives and restores without removing POS lookup history or changing identity', async () => {
    const { record } = authenticated();
    expect((await PATCH(request({ action: 'archive', revision: 1 }), params)).status).toBe(200);
    expect((await (await lookup(lookupRequest())).json()).customer).toBeNull();
    expect(record).toMatchObject({ id, active: false, revision: 2 });
    expect((await PATCH(request({ action: 'restore', revision: 2 }), params)).status).toBe(200);
    expect((await (await lookup(lookupRequest())).json()).customer.id).toBe(id);
  });

  it('returns a conflict before overwriting changes from another editor', async () => {
    const { record } = authenticated();
    expect((await PATCH(request(edit), params)).status).toBe(200);
    expect((await PATCH(request({ ...edit, customer: { ...profile, name: 'Stale Name' } }), params)).status).toBe(409);
    expect(record.name).toBe(profile.name);
  });

  it.each(['cashier', 'accountant', 'service_technician', 'farm_operator'])('blocks customer lifecycle changes by %s', async role => {
    const { updateOne } = authenticated(role);
    expect((await PATCH(request(edit), params)).status).toBe(403);
    expect(updateOne).not.toHaveBeenCalled();
  });

  it('rejects attempts to edit balance or to change account status with a profile update', async () => {
    const { updateOne } = authenticated();
    expect((await PATCH(request({ ...edit, customer: { ...profile, balance: '0.00', active: false } }), params)).status).toBe(400);
    expect(updateOne).not.toHaveBeenCalled();
  });
});

describe('archived customer collections', () => {
  const session = {} as ClientSession;
  const draft = { paymentId: 'qa-payment', customerId: id, amount: '200.00', divisionId: 'aquarium-shop', method: 'bank_transfer', originMode: 'online', notes: '' } as const;
  const actor = { id: 'manager-id', role: 'manager' };

  function paymentDatabase(due: string) {
    const balance = { balance: amount(due) };
    const applied = vi.fn(), receipt = vi.fn(), allocation = vi.fn();
    const context: Record<string, object> = {
      customers: { findOne: vi.fn(async () => ({ id, active: false, name: profile.name })) },
      divisions: { findOne: vi.fn(async () => ({ id: draft.divisionId })) },
      customer_balances: { findOne: vi.fn(async () => balance), updateOne: applied },
      sales: { find: vi.fn(() => ({ toArray: async () => [{ id: 'qa-existing-sale', dueAmount: amount(due) }] })) },
      payment_allocations: { find: vi.fn(() => ({ toArray: async () => [] })), insertOne: allocation },
      customer_payments: { findOne: vi.fn(async () => null), insertOne: receipt },
      document_counters: { updateOne: vi.fn(), findOne: vi.fn(async () => ({ value: 1 })) }
    };
    return { database: { collection: (key: string) => context[key] } as unknown as Db, applied, receipt, allocation };
  }

  it('collects the due against an existing invoice without recording an advance', async () => {
    const { database, receipt, allocation } = paymentDatabase('200.00');
    const result = await createCustomerPaymentInTransaction(database, session, actor, draft);
    expect(result).toMatchObject({ appliedAmount: '200.00', advanceAmount: '0.00' });
    expect(receipt).toHaveBeenCalledWith(expect.objectContaining({ customerId: id }), { session });
    expect(allocation).toHaveBeenCalledWith(expect.objectContaining({ saleId: 'qa-existing-sale', customerId: id }), { session });
  });

  it('rejects archived-customer overpayments before saving a receipt or changing balance', async () => {
    const { database, applied, receipt } = paymentDatabase('150.00');
    await expect(createCustomerPaymentInTransaction(database, session, actor, draft)).rejects.toThrow('ARCHIVED_CUSTOMER_PAYMENT_EXCEEDS_DUE');
    expect(applied).not.toHaveBeenCalled();
    expect(receipt).not.toHaveBeenCalled();
  });
});
