import { randomUUID } from 'node:crypto';
import { Decimal128, type ClientSession, type Db } from 'mongodb';
import { validateBalancedEntry, type JournalLineInput } from './journal';

export type JournalEntryDraft = {
  transactionId: string;
  divisionId: string;
  occurredAt: Date;
  description: string;
  lines: JournalLineInput[];
};

export async function appendJournalEntry(database: Db, session: ClientSession, draft: JournalEntryDraft) {
  const entries = database.collection('journal_entries');
  const existing = await entries.findOne({ transactionId: draft.transactionId }, { session });
  if (existing) return { inserted: false, entryId: String(existing.id) };

  const lines = validateBalancedEntry(draft.lines);
  const accountIds = [...new Set(lines.map(line => line.accountId))];
  const accounts = await database.collection('chart_of_accounts').find({ id: { $in: accountIds }, active: true }, { projection: { _id: 0, id: 1 }, session }).toArray();
  if (accounts.length !== accountIds.length) throw new Error('Journal references a missing or inactive account.');

  const entryId = randomUUID();
  await entries.insertOne({
    id: entryId,
    transactionId: draft.transactionId,
    divisionId: draft.divisionId,
    occurredAt: draft.occurredAt,
    description: draft.description.trim().slice(0, 240),
    lines: lines.map(({ debit, credit, ...line }) => ({ ...line, debit: Decimal128.fromString(debit), credit: Decimal128.fromString(credit) })),
    immutable: true,
    createdAt: new Date()
  }, { session });
  return { inserted: true, entryId };
}

export function decimal128Amount(value: string): Decimal128 {
  if (!/^-?\d+(\.\d{1,2})?$/.test(value)) throw new Error('Journal amounts must be currency values with up to two decimal places.');
  return Decimal128.fromString(value);
}
