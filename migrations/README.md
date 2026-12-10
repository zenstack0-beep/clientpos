# Blue Water database migrations

Use additive, repeatable migrations with explicit product-scoped IDs, pre-migration backup steps, and documented rollback. Never drop collections or delete customer records automatically.

`0001-initial-business.ts` seeds the empty Blue Water workspace, divisions, locations, chart of accounts, role catalog, and catalogue configuration in the same transaction as first-owner setup. It creates no products, customers, sales, purchases, balances, or sample records.

`0002-payment-accounts.ts` additively seeds bank and card-clearing accounts using `$setOnInsert` and records its version in the setup transaction. It does not replace or remove chart rows. Rollback: disable payment methods in application configuration; retain posted journal history and account rows. Do not delete accounts after use.

`0003-advance-accounts.ts` additively seeds supplier-advance and customer-advance accounts. Rollback: disable advance receipt and payment workflows while preserving any posted balances and journal history.

`0004-operational-indexes.ts` creates named business-key, idempotency, lookup, and statement-history indexes. It runs index creation outside the setup transaction (MongoDB forbids `createIndexes` inside a multi-document transaction), then records version 4 in the setup transaction. Re-running index creation is idempotent and does not delete records or indexes. Rollback: leave indexes in place; a future code version can stop using an index, then an operator may review and remove it only after a separate backup and query plan review.

`0005-user-administration-lock.ts` seeds one singleton lock row used to serialize staff access changes and records version 5 in the first-owner transaction. It prevents concurrent owner changes from disabling or demoting the last active owner. Rollback: retain the lock row; older code can ignore it safely.

`0006-inventory-transfers.ts` creates unique transfer ID/number indexes and a division/time history index outside transactions, then records version 6 during initial setup. Rollback: retain the indexes and immutable transfer/movement records; disable transfer entry in a later code release rather than deleting history.

`0007-inventory-adjustments.ts` creates unique adjustment ID/number indexes and a global history index outside transactions. In the setup transaction it additively seeds the inventory adjustment gain account and records version 7. Rollback: retain the account, indexes, adjustment, movement, and journal history; disable new adjustments in a later code release rather than deleting or reversing history automatically.

`0008-farm-records.ts` creates unique fish-batch and farm-event identifiers plus batch/event history indexes. It records migration version 8 during first-owner setup. Existing workspaces must run `node scripts/migrate-farm-records.mjs --backup-verified` only after verifying a restorable backup; this explicit script creates the indexes and records migration 8, without modifying business records. Rollback: keep all indexes and immutable farm events; disable new farm records in a later release rather than deleting history. Farm quantities are not financially valued by this migration. If a unique index fails because existing records contain duplicate keys, stop and resolve those records manually; the script does not remove data.

`0009-sale-returns.ts` creates unique return IDs/numbers and a sale-history index, seeds the sales returns and allowances account, and records migration 9. Existing workspaces must first verify a restorable backup and then run `node scripts/migrate-sale-returns.mjs --backup-verified`. Index creation is repeatable and does not update sales; migration account insertion is `$setOnInsert`. If return IDs or numbers conflict, resolve those keys manually. Rollback: preserve indexes, the account, return docs, stock movements, payment allocations, and journals; disable new returns in a later code release. Never erase or reverse posted transactions automatically.

`0009-sale-returns.ts` creates unique return IDs/numbers and a sale-history index, seeds the sales returns and allowances account, and records migration 9. Existing workspaces must first verify a restorable backup and then run `node scripts/migrate-sale-returns.mjs --backup-verified`. Index creation is repeatable and does not update sales; migration account insertion is `$setOnInsert`. If return IDs or numbers conflict, resolve those keys manually. Rollback: preserve indexes, the account, return docs, stock movements, payment allocations, and journals; disable new returns in a later code release. Never erase or reverse posted transactions automatically.

Before applying any versioned migration to a database with business records, verify a restorable backup. A duplicate-key failure stops owner setup before business setup commits; resolve duplicate source records deliberately, never by automatic deletion.
