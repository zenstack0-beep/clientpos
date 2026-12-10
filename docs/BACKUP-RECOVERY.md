# Backup and recovery

## Verified so far

Only source backups exist: the pre-replacement tar archive and verified Git bundle described in [rollback plan](ROLLBACK-PLAN.md). No legacy production data was connected, exported, or modified. No Blue Water Atlas migration has run; the selected development database received only a read-only ping.

## Required before production

- Configure Atlas automated backups/PITR according to the customer-owned Atlas tier and retention requirements.
- Verify a restorable snapshot and record the restore procedure before first production migration.
- Export existing production data securely using the customer-approved owner process; do not connect this app to the legacy database.
- Store backup credentials and archives in customer-owned secure storage, never in the repo or chat.
- Before each versioned migration, take and verify a backup; migrations are additive and do not delete collections/records.
- Test restoration into an isolated database, then reconcile sales, inventory movements, payables, receivables, and journals.

## Browser data limitation

Pending browser operations are encrypted in IndexedDB but there is no recovery export/import yet. Clearing browser data, private browsing, storage eviction, or device failure can remove unsynchronized work. Do not treat browser storage as a backup.
