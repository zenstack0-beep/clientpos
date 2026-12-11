import { randomUUID, timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { getDatabase } from '@/lib/database/client';
import { passwordHash } from '@/lib/security/password';
import { writeSession } from '@/lib/security/session';
import { setupSchema } from '@/lib/validation/auth';
import { seedInitialBusiness } from '@/migrations/0001-initial-business';
import { applyPaymentAccountsMigration } from '@/migrations/0002-payment-accounts';
import { applyAdvanceAccountsMigration } from '@/migrations/0003-advance-accounts';
import { ensureOperationalIndexes, recordOperationalIndexesMigration } from '@/migrations/0004-operational-indexes';
import { seedUserAdministrationLock } from '@/migrations/0005-user-administration-lock';
import { ensureInventoryTransferIndexes, recordInventoryTransferMigration } from '@/migrations/0006-inventory-transfers';
import { applyInventoryAdjustmentMigration, ensureInventoryAdjustmentIndexes } from '@/migrations/0007-inventory-adjustments';
import { ensureFarmRecordIndexes, recordFarmRecordsMigration } from '@/migrations/0008-farm-records';
import { applySaleReturnMigration, ensureSaleReturnIndexes } from '@/migrations/0009-sale-returns';
import { applyPurchaseReturnMigration, ensurePurchaseReturnIndexes } from '@/migrations/0010-purchase-returns';
import { ensureSyncConflictIndexes, recordSyncConflictMigration } from '@/migrations/0011-sync-conflicts';
import { ensureSyncDeviceIndexes, recordSyncDeviceMigration } from '@/migrations/0012-sync-devices';
import { ensureInventoryHistoryIndexes, recordInventoryHistoryMigration } from '@/migrations/0013-inventory-history';
import { ensureCashSessionIndexes, recordCashSessionMigration, seedCashRegisters } from '@/migrations/0014-cash-sessions';
import { applyCashOverageAccountMigration } from '@/migrations/0015-cash-overage-account';
import { ensureCashSessionDeviceRecoveryIndexes, recordCashSessionDeviceRecoveryMigration } from '@/migrations/0016-cash-session-device-recovery';
import { ensureFarmInfrastructureIndexes, recordFarmInfrastructureMigration } from '@/migrations/0017-farm-infrastructure';
import { ensureServiceJobIndexes, recordServiceJobsMigration } from '@/migrations/0018-service-jobs';
import { ensureServiceContractIndexes, recordServiceContractsMigration } from '@/migrations/0019-service-contracts';
import { ensureServiceJobLocationIndexes, recordServiceJobLocationsMigration } from '@/migrations/0020-service-job-locations';
import { ensureServiceMaterialIssueIndexes, recordServiceMaterialIssuesMigration } from '@/migrations/0021-service-material-issues';
import { ensureProductHistoryIndexes, recordProductHistoryMigration } from '@/migrations/0022-product-history';
import { ensureCatalogCategoryIndexes, recordCatalogCategoriesMigration } from '@/migrations/0023-catalog-categories';
import { ensureCatalogImportIndexes, recordCatalogImportsMigration } from '@/migrations/0024-catalog-imports';

export const runtime = 'nodejs';

function tokenMatches(supplied: string, expected: string): boolean {
  const a = Buffer.from(supplied), b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function POST(request: Request) {
  const expectedToken = process.env.INITIAL_ADMIN_SETUP_TOKEN;
  if (!expectedToken || expectedToken.length < 32 || !process.env.AUTH_SECRET || process.env.AUTH_SECRET.length < 32 || !process.env.MONGODB_URI || !process.env.MONGODB_DATABASE) return NextResponse.json({ error: 'Initial administrator setup is not enabled.' }, { status: 404 });
  const rawBody = await request.text();
  if (Buffer.byteLength(rawBody) > 8192) return NextResponse.json({ error: 'Setup request is too large.' }, { status: 413 });
  let body: unknown = null;
  try { body = JSON.parse(rawBody); } catch { /* validation returns a generic message below */ }
  const parsed = setupSchema.safeParse(body);
  if (!parsed.success) {
    const invalidFields = [...new Set(parsed.error.issues.map(issue => String(issue.path[0] || 'request')))];
    return NextResponse.json({ error: 'Check the setup details and try again.', invalidFields }, { status: 400, headers: { 'Cache-Control': 'no-store' } });
  }
  if (!tokenMatches(parsed.data.setupToken, expectedToken)) return NextResponse.json({ error: 'Setup token is invalid.' }, { status: 403 });
  const database = await getDatabase();
  const users = database.collection('users');
  if (await users.estimatedDocumentCount() !== 0) return NextResponse.json({ error: 'Initial setup has already been completed.' }, { status: 409 });
  const now = new Date();
  await ensureOperationalIndexes(database);
  await ensureInventoryTransferIndexes(database);
  await ensureInventoryAdjustmentIndexes(database);
  await ensureFarmRecordIndexes(database);
  await ensureSaleReturnIndexes(database);
  await ensurePurchaseReturnIndexes(database);
  await ensureSyncConflictIndexes(database);
  await ensureSyncDeviceIndexes(database);
  await ensureInventoryHistoryIndexes(database);
  await ensureCashSessionIndexes(database);
  await ensureCashSessionDeviceRecoveryIndexes(database);
  await ensureFarmInfrastructureIndexes(database);
  await ensureServiceJobIndexes(database);
  await ensureServiceContractIndexes(database);
  await ensureServiceJobLocationIndexes(database);
  await ensureServiceMaterialIssueIndexes(database);
  await ensureProductHistoryIndexes(database);
  await ensureCatalogCategoryIndexes(database);
  await ensureCatalogImportIndexes(database);
  await seedCashRegisters(database);
  const owner = { id: randomUUID(), name: parsed.data.ownerName, username: parsed.data.username, usernameNormalized: parsed.data.username, hash: await passwordHash(parsed.data.password), role: 'owner', active: true, sessionVersion: 0, createdAt: now, updatedAt: now };
  const client = database.client;
  const transaction = client.startSession();
  try {
    await transaction.withTransaction(async () => {
      if (await users.findOne({}, { session: transaction })) throw new Error('SETUP_ALREADY_DONE');
      await users.insertOne(owner, { session: transaction });
      await seedInitialBusiness(database, transaction, parsed.data.businessName, now);
      await applyPaymentAccountsMigration(database, transaction, now);
      await applyAdvanceAccountsMigration(database, transaction, now);
      await recordOperationalIndexesMigration(database, transaction, now);
      await seedUserAdministrationLock(database, transaction, now);
      await recordInventoryTransferMigration(database, transaction, now);
      await applyInventoryAdjustmentMigration(database, transaction, now);
      await recordFarmRecordsMigration(database, transaction, now);
      await applySaleReturnMigration(database, transaction, now);
      await applyPurchaseReturnMigration(database, transaction, now);
      await recordSyncConflictMigration(database, transaction, now);
      await recordSyncDeviceMigration(database, transaction, now);
      await recordInventoryHistoryMigration(database, transaction, now);
      await recordCashSessionMigration(database, transaction, now);
      await applyCashOverageAccountMigration(database, transaction, now);
      await recordCashSessionDeviceRecoveryMigration(database, transaction, now);
      await recordFarmInfrastructureMigration(database, transaction, now);
      await recordServiceJobsMigration(database, transaction, now);
      await recordServiceContractsMigration(database, transaction, now);
      await recordServiceJobLocationsMigration(database, transaction, now);
      await recordServiceMaterialIssuesMigration(database, transaction, now);
      await recordProductHistoryMigration(database, transaction, now);
      await recordCatalogCategoriesMigration(database, transaction, now);
      await recordCatalogImportsMigration(database, transaction, now);
    });
  } catch (error) {
    if ((error as Error).message === 'SETUP_ALREADY_DONE' || (error as { code?: number }).code === 11000) return NextResponse.json({ error: 'Initial setup has already been completed.' }, { status: 409 });
    throw error;
  } finally { await transaction.endSession(); }
  await writeSession(owner);
  return NextResponse.json({ ok: true }, { status: 201 });
}
