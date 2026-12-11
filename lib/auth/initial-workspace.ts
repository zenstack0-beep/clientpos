import { randomUUID } from 'node:crypto';
import type { ClientSession, Db } from 'mongodb';
import { passwordHash } from '@/lib/security/password';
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

export type InitialOwnerInput = { name: string; username: string; password: string; businessName: string };
export type InitialOwner = {
  id: string; name: string; username: string; usernameNormalized: string; hash: string;
  role: 'owner'; active: true; sessionVersion: number; createdAt: Date; updatedAt: Date;
};

export async function hasExistingWorkspaceData(database: Db) {
  const collections = await database.listCollections({}, { nameOnly: true }).toArray();
  const businessCollections = collections.filter(({ name }) => name !== 'auth_attempts' && !name.startsWith('system.'));
  const existingRecords = await Promise.all(businessCollections.map(({ name }) =>
    database.collection(name).findOne({}, { projection: { _id: 1 } })
  ));
  return existingRecords.some(Boolean);
}

function alreadyInitialized() {
  return new Error('INITIAL_WORKSPACE_ALREADY_EXISTS');
}

export async function initializeFirstWorkspace(database: Db, input: InitialOwnerInput): Promise<InitialOwner | null> {
  const users = database.collection<InitialOwner>('users');
  if (await hasExistingWorkspaceData(database)) return null;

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

  const now = new Date();
  const owner: InitialOwner = {
    id: randomUUID(), name: input.name, username: input.username, usernameNormalized: input.username,
    hash: await passwordHash(input.password), role: 'owner', active: true, sessionVersion: 0, createdAt: now, updatedAt: now
  };
  const session = database.client.startSession();
  try {
    await session.withTransaction(async () => {
      if (await users.findOne({}, { session })) throw alreadyInitialized();
      if (await database.collection<{ _id: string }>('business_config').findOne({ _id: 'main' }, { session })) throw alreadyInitialized();
      if (await database.collection<{ _id: string }>('schema_migrations').findOne({}, { session })) throw alreadyInitialized();

      await users.insertOne(owner, { session });
      await seedInitialBusiness(database, session, input.businessName, now);
      await applyPaymentAccountsMigration(database, session, now);
      await applyAdvanceAccountsMigration(database, session, now);
      await recordOperationalIndexesMigration(database, session, now);
      await seedUserAdministrationLock(database, session, now);
      await recordInventoryTransferMigration(database, session, now);
      await applyInventoryAdjustmentMigration(database, session, now);
      await recordFarmRecordsMigration(database, session, now);
      await applySaleReturnMigration(database, session, now);
      await applyPurchaseReturnMigration(database, session, now);
      await recordSyncConflictMigration(database, session, now);
      await recordSyncDeviceMigration(database, session, now);
      await recordInventoryHistoryMigration(database, session, now);
      await seedCashRegisters(database, session, now);
      await recordCashSessionMigration(database, session, now);
      await applyCashOverageAccountMigration(database, session, now);
      await recordCashSessionDeviceRecoveryMigration(database, session, now);
      await recordFarmInfrastructureMigration(database, session, now);
      await recordServiceJobsMigration(database, session, now);
      await recordServiceContractsMigration(database, session, now);
      await recordServiceJobLocationsMigration(database, session, now);
      await recordServiceMaterialIssuesMigration(database, session, now);
      await recordProductHistoryMigration(database, session, now);
      await recordCatalogCategoriesMigration(database, session, now);
      await recordCatalogImportsMigration(database, session, now);
    });
    return owner;
  } catch (error) {
    if ((error as Error).message === 'INITIAL_WORKSPACE_ALREADY_EXISTS' || (error as { code?: number }).code === 11000) return null;
    throw error;
  } finally {
    await session.endSession();
  }
}
