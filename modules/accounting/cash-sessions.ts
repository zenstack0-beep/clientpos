import Decimal from 'decimal.js';
import { createHash } from 'node:crypto';
import { Decimal128, type ClientSession, type Db } from 'mongodb';
import { decimal, money } from '@/lib/financial/decimal';
import { calculateExpectedCash } from '@/lib/financial/cash-session';
import { appendJournalEntry } from './ledger';

type CashActor = { id: string; name: string; role: string; deviceId?: string };
type CashSession = { id: string; registerId: string; divisionId: string; locationId: string; cashierUserId: string; deviceId?: string; browserAssignmentEventId?: string; status: string; openingCash: Decimal128; cashSales: Decimal128; cashReceipts?: Decimal128; cashPayments?: Decimal128; cashRefunds?: Decimal128; cashPurchaseRefunds?: Decimal128; cashIn: Decimal128; cashOut: Decimal128; cashExpenses: Decimal128; openedAt: Date; closedAt?: Date; countedCash?: Decimal128; expectedCash?: Decimal128; variance?: Decimal128; closeEventId?: string; closePayloadHash?: string };
type CashSessionDraft = { sessionId: string; registerId: string; openingCash: string; deviceId: string };
type CashEntryDraft = { eventId: string; sessionId: string; kind: 'cash_in' | 'cash_out' | 'expense'; amount: string; note: string };
type CashSessionDeviceEvent = { _id: string; id: string; sessionId: string; cashierUserId: string; previousDeviceId?: string; previousDeviceLabel?: string; newDeviceId: string; newDeviceLabel: string; actorUserId: string; actorName: string; reason: string; payloadHash: string; occurredAt: Date };

const text = (value?: Decimal128) => value?.toString() || '0.00';
const fingerprint = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

export function expectedCash(session: Pick<CashSession, 'openingCash' | 'cashSales' | 'cashReceipts' | 'cashPayments' | 'cashRefunds' | 'cashPurchaseRefunds' | 'cashIn' | 'cashOut' | 'cashExpenses'>): string {
  return calculateExpectedCash({ openingCash: text(session.openingCash), cashSales: text(session.cashSales), cashReceipts: text(session.cashReceipts), cashPayments: text(session.cashPayments), cashRefunds: text(session.cashRefunds), cashPurchaseRefunds: text(session.cashPurchaseRefunds), cashIn: text(session.cashIn), cashOut: text(session.cashOut), cashExpenses: text(session.cashExpenses) });
}

export function sameCashSessionDevice(sessionDeviceId?: string, requesterDeviceId?: string): boolean {
  return Boolean(sessionDeviceId && requesterDeviceId && sessionDeviceId === requesterDeviceId);
}

export async function findOpenCashSession(database: Db, transaction: ClientSession, actorId: string, sessionId: string, divisionId: string, deviceId: string) {
  if (!deviceId) throw new Error('CASH_SESSION_DEVICE_REQUIRED');
  const sessions = database.collection<CashSession>('cash_sessions');
  const filter = { id: sessionId, cashierUserId: actorId, divisionId, status: 'open' };
  const row = await sessions.findOne(filter, { session: transaction, projection: { _id: 0, id: 1, registerId: 1, divisionId: 1, locationId: 1, cashierUserId: 1, deviceId: 1, status: 1 } });
  if (!row) return null;
  if (sameCashSessionDevice(row.deviceId, deviceId)) return row;
  if (row.deviceId) throw new Error('CASH_SESSION_DEVICE_MISMATCH');
  const claimed = await sessions.updateOne({ ...filter, deviceId: { $exists: false } }, { $set: { deviceId, updatedAt: new Date() } }, { session: transaction });
  if (claimed.matchedCount !== 1) throw new Error('CASH_SESSION_DEVICE_MISMATCH');
  return { ...row, deviceId };
}

export async function addCashSessionAmount(database: Db, transaction: ClientSession, input: {
  sessionId: string; actorId: string; divisionId: string; deviceId: string; field: 'cashReceipts' | 'cashPayments' | 'cashRefunds' | 'cashPurchaseRefunds'; amount: string
}) {
  const amount = money(input.amount);
  if (!amount.isPositive()) throw new Error('CASH_SESSION_AMOUNT_INVALID');
  const result = await database.collection('cash_sessions').updateOne(
    { id: input.sessionId, cashierUserId: input.actorId, divisionId: input.divisionId, deviceId: input.deviceId, status: 'open' },
    { $inc: { [input.field]: Decimal128.fromString(amount.toFixed(2)) }, $set: { updatedAt: new Date() } },
    { session: transaction }
  );
  if (result.matchedCount !== 1) throw new Error('CASH_SESSION_UNAVAILABLE');
}

export function cashEntryJournalLines(kind: CashEntryDraft['kind'], amount: string, divisionId: string, note: string) {
  if (kind === 'cash_in') return [
    { accountId: 'account-1000', debit: amount, credit: '0.00', divisionId, memo: 'Drawer cash received from bank' },
    { accountId: 'account-1010', debit: '0.00', credit: amount, divisionId, memo: 'Bank transfer to drawer' }
  ];
  if (kind === 'cash_out') return [
    { accountId: 'account-1010', debit: amount, credit: '0.00', divisionId, memo: 'Bank deposit from drawer' },
    { accountId: 'account-1000', debit: '0.00', credit: amount, divisionId, memo: 'Drawer transfer to bank' }
  ];
  return [
    { accountId: 'account-6000', debit: amount, credit: '0.00', divisionId, memo: note.trim() },
    { accountId: 'account-1000', debit: '0.00', credit: amount, divisionId, memo: 'Cash expense paid from drawer' }
  ];
}

export function cashVarianceJournalLines(variance: string, divisionId: string) {
  const difference = money(variance);
  if (difference.isNegative()) return [
    { accountId: 'account-6200', debit: difference.abs().toFixed(2), credit: '0.00', divisionId, memo: 'Cash shortage' },
    { accountId: 'account-1000', debit: '0.00', credit: difference.abs().toFixed(2), divisionId, memo: 'Cash drawer shortage' }
  ];
  if (difference.gt(0)) return [
    { accountId: 'account-1000', debit: difference.toFixed(2), credit: '0.00', divisionId, memo: 'Cash drawer overage' },
    { accountId: 'account-4300', debit: '0.00', credit: difference.toFixed(2), divisionId, memo: 'Cash overage' }
  ];
  return [];
}

export async function openCashSession(database: Db, transaction: ClientSession, actor: CashActor, draft: CashSessionDraft) {
  const registers = database.collection<{ id: string; name: string; divisionId: string; locationId: string; active: boolean }>('cash_registers');
  const register = await registers.findOne({ id: draft.registerId, active: true }, { session: transaction });
  if (!register) throw new Error('CASH_REGISTER_UNAVAILABLE');
  if (actor.role === 'cashier' && register.divisionId !== 'aquarium-shop') throw new Error('CASH_REGISTER_UNAVAILABLE');
  const division = await database.collection('divisions').findOne({ id: register.divisionId, active: true }, { session: transaction, projection: { _id: 0, id: 1 } });
  const location = await database.collection('inventory_locations').findOne({ id: register.locationId, active: true, divisionIds: register.divisionId }, { session: transaction, projection: { _id: 0, id: 1 } });
  if (!division || !location) throw new Error('CASH_REGISTER_UNAVAILABLE');
  const sessions = database.collection<CashSession>('cash_sessions');
  const duplicate = await sessions.findOne({ id: draft.sessionId }, { session: transaction });
  if (duplicate) {
    if (duplicate.cashierUserId !== actor.id || duplicate.registerId !== draft.registerId || text(duplicate.openingCash) !== money(draft.openingCash).toFixed(2)) throw new Error('CASH_SESSION_ID_CONFLICT');
    if (duplicate.deviceId && duplicate.deviceId !== draft.deviceId) throw new Error('CASH_SESSION_DEVICE_MISMATCH');
    return { sessionId: duplicate.id, status: duplicate.status, duplicate: true };
  }
  if (await sessions.findOne({ cashierUserId: actor.id, status: 'open' }, { session: transaction, projection: { _id: 0, id: 1 } })) throw new Error('CASHIER_SESSION_ALREADY_OPEN');
  const now = new Date();
  const row = {
    id: draft.sessionId, registerId: register.id, registerName: register.name, divisionId: register.divisionId, locationId: register.locationId,
    cashierUserId: actor.id, cashierName: actor.name, deviceId: draft.deviceId, status: 'open',
    openingCash: Decimal128.fromString(money(draft.openingCash).toFixed(2)), cashSales: Decimal128.fromString('0.00'),
    cashReceipts: Decimal128.fromString('0.00'), cashPayments: Decimal128.fromString('0.00'), cashRefunds: Decimal128.fromString('0.00'), cashPurchaseRefunds: Decimal128.fromString('0.00'),
    cashIn: Decimal128.fromString('0.00'), cashOut: Decimal128.fromString('0.00'), cashExpenses: Decimal128.fromString('0.00'),
    openedAt: now, createdAt: now, updatedAt: now
  };
  try { await sessions.insertOne(row, { session: transaction }); }
  catch (error) { if ((error as { code?: number }).code === 11000) throw new Error('CASH_REGISTER_ALREADY_OPEN'); throw error; }
  return { sessionId: row.id, status: row.status, duplicate: false };
}

export async function recordCashEntry(database: Db, transaction: ClientSession, actor: CashActor, draft: CashEntryDraft) {
  const entries = database.collection('cash_entries');
  const payloadHash = fingerprint({ sessionId: draft.sessionId, kind: draft.kind, amount: money(draft.amount).toFixed(2), note: draft.note.trim() });
  const duplicate = await entries.findOne<{ id: string; payloadHash?: string; sessionId: string; cashierUserId: string; deviceId?: string; amount: Decimal128 }>({ id: draft.eventId }, { session: transaction });
  if (duplicate) {
    if (duplicate.cashierUserId !== actor.id || duplicate.sessionId !== draft.sessionId || (duplicate.deviceId && duplicate.deviceId !== actor.deviceId) || duplicate.payloadHash !== payloadHash) throw new Error('CASH_ENTRY_ID_CONFLICT');
    return { eventId: duplicate.id, amount: duplicate.amount.toString(), duplicate: true };
  }
  const sessions = database.collection<CashSession>('cash_sessions');
  const initialSession = await sessions.findOne({ id: draft.sessionId, cashierUserId: actor.id, status: 'open' }, { session: transaction });
  if (!initialSession) throw new Error('CASH_SESSION_UNAVAILABLE');
  const cashSession = await findOpenCashSession(database, transaction, actor.id, draft.sessionId, initialSession.divisionId, actor.deviceId || '');
  if (!cashSession) throw new Error('CASH_SESSION_UNAVAILABLE');
  const amount = money(draft.amount);
  if (!amount.gt(0)) throw new Error('CASH_ENTRY_AMOUNT_INVALID');
  // This snapshot and the update below are in the same transaction. A competing
  // outflow writes the same drawer row and forces this check to run again.
  if (draft.kind !== 'cash_in' && amount.gt(decimal(expectedCash(initialSession)))) {
    throw new Error('CASH_ENTRY_DRAWER_INSUFFICIENT');
  }
  const field = draft.kind === 'cash_in' ? 'cashIn' : draft.kind === 'expense' ? 'cashExpenses' : 'cashOut';
  const now = new Date();
  const journalLines = cashEntryJournalLines(draft.kind, amount.toFixed(2), cashSession.divisionId, draft.note);
  await entries.insertOne({ id: draft.eventId, payloadHash, sessionId: draft.sessionId, registerId: cashSession.registerId, cashierUserId: actor.id, deviceId: cashSession.deviceId, kind: draft.kind, amount: Decimal128.fromString(amount.toFixed(2)), note: draft.note.trim(), occurredAt: now, createdAt: now }, { session: transaction });
  const updated = await sessions.updateOne({ id: draft.sessionId, cashierUserId: actor.id, deviceId: cashSession.deviceId, status: 'open' }, { $inc: { [field]: Decimal128.fromString(amount.toFixed(2)) }, $set: { updatedAt: now } }, { session: transaction });
  if (updated.matchedCount !== 1) throw new Error('CASH_SESSION_UNAVAILABLE');
  await appendJournalEntry(database, transaction, { transactionId: draft.eventId, divisionId: cashSession.divisionId, occurredAt: now, description: `Cash drawer ${draft.kind.replace('_', ' ')} · ${cashSession.registerId}`, lines: journalLines });
  return { eventId: draft.eventId, amount: amount.toFixed(2), duplicate: false };
}

export async function closeCashSession(database: Db, transaction: ClientSession, actor: CashActor, input: { closeEventId: string; sessionId: string; countedCash: string; note: string; expectedCashAtCount?: string }) {
  const sessions = database.collection<CashSession>('cash_sessions');
  let row = await sessions.findOne({ id: input.sessionId, cashierUserId: actor.id }, { session: transaction });
  if (!row) throw new Error('CASH_SESSION_UNAVAILABLE');
  if (row.status === 'open') {
    const bound = await findOpenCashSession(database, transaction, actor.id, row.id, row.divisionId, actor.deviceId || '');
    if (!bound) throw new Error('CASH_SESSION_UNAVAILABLE');
    row = { ...row, deviceId: bound.deviceId };
  }
  if (row.deviceId && row.deviceId !== actor.deviceId) throw new Error('CASH_SESSION_DEVICE_MISMATCH');
  const closePayloadHash = fingerprint({ countedCash: money(input.countedCash).toFixed(2), note: input.note.trim() });
  if (row.status !== 'open') {
    if (row.closeEventId !== input.closeEventId || row.closePayloadHash !== closePayloadHash) throw new Error('CASH_SESSION_UNAVAILABLE');
    return { sessionId: row.id, status: row.status, expectedCash: text(row.expectedCash), countedCash: text(row.countedCash), variance: text(row.variance), duplicate: true };
  }
  const counted = money(input.countedCash), expected = decimal(expectedCash(row)), variance = money(counted.minus(expected));
  if (input.expectedCashAtCount !== undefined && !expected.eq(money(input.expectedCashAtCount))) {
    throw new Error('CASH_COUNT_EXPECTED_CHANGED');
  }
  const status = variance.isZero() ? 'closed' : 'review_required';
  const now = new Date();
  const updated = await sessions.updateOne({ id: row.id, cashierUserId: actor.id, deviceId: row.deviceId, status: 'open' }, { $set: {
    status, countedCash: Decimal128.fromString(counted.toFixed(2)), expectedCash: Decimal128.fromString(expected.toFixed(2)), variance: Decimal128.fromString(variance.toFixed(2)),
    closingNote: input.note.trim(), closeEventId: input.closeEventId, closePayloadHash, closedAt: now, updatedAt: now, ...(status === 'closed' ? { approvedAt: now, approvedByUserId: actor.id } : {})
  } }, { session: transaction });
  if (updated.matchedCount !== 1) throw new Error('CASH_SESSION_UNAVAILABLE');
  return { sessionId: row.id, status, expectedCash: expected.toFixed(2), countedCash: counted.toFixed(2), variance: variance.toFixed(2), duplicate: false };
}

export async function reassignCashSessionDevice(database: Db, transaction: ClientSession, actor: CashActor, input: { eventId: string; sessionId: string; deviceId: string; reason: string; resume?: { expectedAssignment: string | null } }) {
  const reason = input.reason.trim();
  const payloadHash = fingerprint({ sessionId: input.sessionId, deviceId: input.deviceId, reason, ...(input.resume ? { resume: input.resume } : {}) });
  if (input.resume && actor.deviceId !== input.deviceId) throw new Error('CASH_SESSION_TARGET_DEVICE_UNAVAILABLE');
  const events = database.collection<CashSessionDeviceEvent>('cash_session_events');
  const duplicate = await events.findOne({ _id: input.eventId }, { session: transaction });
  if (duplicate) {
    if (duplicate.sessionId !== input.sessionId || duplicate.newDeviceId !== input.deviceId || duplicate.actorUserId !== actor.id || duplicate.payloadHash !== payloadHash) throw new Error('CASH_SESSION_ASSIGNMENT_ID_CONFLICT');
    return { eventId: duplicate.id, sessionId: duplicate.sessionId, deviceId: duplicate.newDeviceId, deviceLabel: duplicate.newDeviceLabel, duplicate: true };
  }

  const sessions = database.collection<CashSession>('cash_sessions');
  const ownerFilter = input.resume ? { cashierUserId: actor.id } : {};
  const row = await sessions.findOne({ id: input.sessionId, status: 'open', ...ownerFilter }, { session: transaction });
  if (!row) throw new Error('CASH_SESSION_UNAVAILABLE');
  const devices = database.collection<{ _id: string; userId: string; label: string; active: boolean }>('sync_devices');
  const target = await devices.findOne({ _id: input.deviceId, userId: row.cashierUserId, active: true }, { session: transaction, projection: { _id: 1, userId: 1, label: 1, active: 1 } });
  if (!target) throw new Error('CASH_SESSION_TARGET_DEVICE_UNAVAILABLE');
  const previousDeviceId = row.deviceId;
  if (previousDeviceId === input.deviceId) {
    if (input.resume) return { sessionId: row.id, deviceId: target._id, deviceLabel: target.label, duplicate: true };
    throw new Error('CASH_SESSION_DEVICE_ALREADY_ASSIGNED');
  }
  if (input.resume && (row.browserAssignmentEventId ?? null) !== input.resume.expectedAssignment) throw new Error('CASH_SESSION_ASSIGNMENT_CHANGED');
  const previous = previousDeviceId ? await devices.findOne({ _id: previousDeviceId, userId: row.cashierUserId }, { session: transaction, projection: { _id: 1, userId: 1, label: 1, active: 1 } }) : null;
  const now = new Date();
  const bindingFilter = Object.prototype.hasOwnProperty.call(row, 'deviceId') ? { deviceId: previousDeviceId } : { deviceId: { $exists: false } };
  const assignmentFilter = input.resume ? { browserAssignmentEventId: input.resume.expectedAssignment ?? { $exists: false } } : {};
  const updated = await sessions.updateOne({ id: row.id, status: 'open', ...ownerFilter, ...bindingFilter, ...assignmentFilter }, { $set: { deviceId: target._id, browserAssignmentEventId: input.eventId, updatedAt: now } }, { session: transaction });
  if (updated.matchedCount !== 1) throw new Error('CASH_SESSION_UNAVAILABLE');
  const event: CashSessionDeviceEvent = {
    _id: input.eventId, id: input.eventId, sessionId: row.id, cashierUserId: row.cashierUserId,
    ...(previousDeviceId ? { previousDeviceId } : {}), ...(previous ? { previousDeviceLabel: previous.label } : {}),
    newDeviceId: target._id, newDeviceLabel: target.label, actorUserId: actor.id, actorName: actor.name,
    reason, payloadHash, occurredAt: now
  };
  try { await events.insertOne(event, { session: transaction }); }
  catch (error) { if ((error as { code?: number }).code === 11000) throw new Error('CASH_SESSION_ASSIGNMENT_ID_CONFLICT'); throw error; }
  return { eventId: event.id, sessionId: row.id, deviceId: target._id, deviceLabel: target.label, duplicate: false };
}

export async function approveCashSession(database: Db, transaction: ClientSession, actor: CashActor, sessionId: string) {
  const now = new Date();
  const sessions = database.collection<CashSession>('cash_sessions');
  const row = await sessions.findOne({ id: sessionId, status: 'review_required' }, { session: transaction });
  if (!row) throw new Error('CASH_SESSION_REVIEW_UNAVAILABLE');
  const variance = money(row.variance?.toString() || '0.00');
  const lines = cashVarianceJournalLines(variance.toFixed(2), row.divisionId);
  if (lines.length) await appendJournalEntry(database, transaction, {
    transactionId: `cash-variance:${row.id}`, divisionId: row.divisionId, occurredAt: row.closedAt || now,
    description: `Cash drawer variance · ${row.registerId}`, lines
  });
  const result = await sessions.updateOne(
    { id: sessionId, status: 'review_required' },
    { $set: { status: 'closed', approvedAt: now, approvedByUserId: actor.id, updatedAt: now } }, { session: transaction }
  );
  if (!result.matchedCount) throw new Error('CASH_SESSION_REVIEW_UNAVAILABLE');
  return { sessionId, status: 'closed' };
}
