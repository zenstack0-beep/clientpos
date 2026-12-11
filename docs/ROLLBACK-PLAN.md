# Rollback plan

## Current state

No Blue Water production database write has occurred. The existing Vercel project and customer-owned database configuration are not changed by this source update. The old application files were removed from the working tree after source backups were verified.

## ERP/offline workspace refresh

This application-only change replaces the separate offline password-verifier prompt with the active profile recorded after normal sign-in and shares the live ERP frame with the offline shell. It uses the existing IndexedDB tables and changes no MongoDB schema or business records. To roll back the application release, revert this commit on `main` and let the connected Vercel project build the previous code. Encrypted pending operations and cached business entities remain on the browser; do not clear browser storage. The service worker may replace its public shell and static-asset cache on activation, but does not clear IndexedDB. No Atlas backup is required for this source-only change because no database was connected or written. Any later schema or business-data migration still requires a verified restorable customer-owned backup under [BACKUP-RECOVERY.md](BACKUP-RECOVERY.md).

## Purchase cash-session linkage

The current purchasing cash-session change is additive and has no database migration. It writes optional `cashSessionId` metadata to new purchases/returns and increments existing session aggregates in the same transaction as each receipt/refund. Rolling back application code does not remove those records or reverse the aggregates; keep the records and expected-cash history intact. Before any production release, verify a restorable database backup and reconcile session totals against immutable purchase and return records. Do not manually decrement a session aggregate as a rollback step.

## Registered-browser cash-session binding

The browser binding adds optional `deviceId` metadata to new open sessions and cash-entry rows; no existing record is rewritten in bulk. An older open session is assigned on its first valid cash operation or close. Owner recovery can reassign an open session only to another active browser of the same cashier; the session update and append-only audit event commit together. Migration 0016 adds audit-history and close-date lookup indexes for existing workspaces. Rolling back the application can ignore these fields, indexes, and event documents; do not unset device IDs, delete audit events, or adjust cash-session totals. No database writes or deployment were made for these changes.

## Fish-farm tank registry

Migration 0017 is additive: it creates unique/lookup indexes for `farm_tanks` and `farm_tank_events`, then records the migration version. Tank documents, tank history, tank IDs on new batches, and tracked count changes are preserved if the application is rolled back. Do not delete tank or event records, remove IDs from batches, or recalculate tank counts automatically. Existing free-text tank labels are not migrated or linked. The migration script is backup-gated and has not been run against any database; no deployment or data write was made.

## Aquarium-service job workflow

Migration 0018 is additive: it creates unique and lookup indexes for `service_jobs` and `service_job_events`, then records migration history. It does not rewrite customers or create jobs. If application code is rolled back after jobs exist, retain jobs, immutable events, customer/location snapshots, and indexes; disable further job writes in application code. Do not delete work orders or history, and do not recalculate or modify customer records automatically. The migration is backup-gated and has not been run against a database; no deployment or data write was made.

## Aquarium-service locations and contract terms

Migration 0019 is additive: it creates indexes for `service_locations`, `service_location_events`, `service_contracts`, and `service_contract_events`, then records migration history. It does not create or rewrite customer, location, or contract data. If application code is rolled back, retain all site/agreement snapshots, immutable events, and indexes; disable further location/contract writes in application code. Do not delete sites, agreements, event history, or customers automatically. Contract records contain fee and billing terms but do not post invoices or balances. The migration is backup-gated and has not been run against any database; no deployment or data write was made.

Migration 0020 adds a service-job index on saved site, scheduled time, and status; it does not alter existing jobs or snapshots. If application code is rolled back, retain the optional site IDs and site snapshots on created jobs and keep the index/history. Do not clear site IDs or rewrite saved work-order details automatically. The migration is backup-gated and has not been run against any database.

## Aquarium-service material issues and job costing

Migration 0021 adds unique issue-ID and job/time indexes and records migration history; it does not create business records. If application code is rolled back after issues exist, preserve `service_material_issues`, inventory movements and balances, service-job material totals/events, journal entries, sync receipts, and indexes. Disable new material issues in a later code release. Never delete issue history, restore already-consumed stock automatically, or reverse posted journals as an application rollback step; corrections require a separately reviewed transaction. The migration is backup-gated and has not been run against any database; no deployment or data write was made.

## Product maintenance and price history

Migration 0022 creates indexes and records migration history only. Product edits update the product document with an optimistic revision and append an event; price edits also append old/new price history. The optional brand and primary-supplier fields are backward-compatible and require no migration. If application code is rolled back, retain updated product fields, supplier snapshots, events, price history, and indexes. Do not restore earlier prices, delete audit records, or delete products automatically. Disable product edits in a later code release if necessary. Offline edits remain encrypted on the originating browser until acknowledged; resolve or preserve every pending/conflicted operation before rolling back code. The migration is backup-gated and has not been run against any database; no deployment or data write was made.

## Product category management

Migration 0023 adds indexes and records migration history only. Category create/activate/deactivate commands update the shared catalog configuration with a revision and append an actor event in one transaction. Deactivation preserves category definitions and product assignments. If application code is rolled back, retain the current category configuration and category events; do not reactivate categories, rewrite product categories, or delete history automatically. Offline product operations remain in their encrypted outboxes and must be retained for review. The migration is backup-gated and has not been run against any database; no deployment or data write was made.

## Product CSV import

Migration 0024 adds indexes for import-history lookup and records migration history only; it does not change products. A completed import inserts products and an audit document in one MongoDB transaction. If application code is rolled back, preserve every imported product, its import audit (including source row mappings and skipped reasons), sync receipt, indexes, and migration history. Do not remove products or clear pending/conflicted encrypted import batches automatically. Disable further imports in a later release and resolve each retained batch before any manual correction. The migration is backup-gated and has not been run against any database; no deployment or data write was made.

## Source recovery

- Pre-replacement source archive: `/private/tmp/retailpro-before-blue-water-20261210.tar.gz` (excluded `.git`, `.env*`, `.aws`, `.vercel`, and `node_modules`).
- Verified Git bundle: `/private/tmp/retailpro-before-blue-water.bundle` (`git bundle verify` succeeded).
- `.git` is read-only in this workspace, so no backup branch/tag was created and no commit was made.

Restore the archive or fetch the bundle into a separate recovery directory first. Do not overwrite the active repo until recovery contents are reviewed. These are source backups, not business-data backups.

## Owner appearance and print settings

This application release adds optional `settings` and `revision` fields to the existing `business_config` singleton. It adds no collection, index, backfill, or migration. Updates arrive as owner-authorized, revision-checked encrypted sync operations. A code rollback leaves the optional settings and any updated business name in place; older code ignores `settings` and continues reading `name`. Do not unset settings or change document counters automatically. Preserve pending settings operations on browsers and resolve conflicts before reapplying settings. No customer database was connected or changed during implementation. Before production release, verify the existing customer-owned backup plan; no database migration is required for this change.

## Production rollback once a future cutover exists

1. Pause writes to Blue Water and export/retain all new Blue Water transactions.
2. Use Vercel's prior ready deployment for `clientpos.vercel.app` as the rollback target.
3. Keep Blue Water's database and newer transactions intact; do not point the legacy app at Blue Water or restore a legacy DB over it.
4. Reconcile transactions created after cutover before resuming operations.
5. Preserve logs and the exact deployment IDs/configuration in a release record.

Do not simply restore a legacy database snapshot and discard transactions created after cutover.


## Stakeholder overview dashboard

This is an application-only dashboard/API change. It adds no MongoDB collection, index, migration, or business-data write, so a database restore is not part of the rollback. The dashboard stores its last successful, role-tagged summary as encrypted metadata in the existing per-user IndexedDB database. Service-worker cache version 4 refreshes only the public offline shell and static assets; it does not delete IndexedDB. A rollback to the previous application release ignores the encrypted overview metadata; do not clear IndexedDB or pending operations. If the deployed UI/API needs rollback, promote the prior ready Vercel deployment for `clientpos.vercel.app` or revert the dashboard commit on `main` and allow the connected project to rebuild. Keep customer Atlas data and pending offline operations intact. Before any later schema or business-data migration, follow [BACKUP-RECOVERY.md](BACKUP-RECOVERY.md), verify a restorable customer-owned Atlas backup, and record the restore procedure.
