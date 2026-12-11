# Implementation delivery inventory

Files are delivered on `codex/retailpro-cost-integrity`, including the earlier replacement, business-flow, and synchronization slices. This inventory records the registered-device authorization update as well. Unrelated local workspace changes are excluded. Ignored local configuration, including `.env.local`, is excluded and must remain private.

## Farm batch and mortality slice

- `app/api/farm/batches/route.ts`
- `app/dashboard/farm/page.tsx`
- `app/dashboard/farm/farm-workspace.tsx`
- `lib/validation/farm.ts`
- `migrations/0008-farm-records.ts`
- `modules/farm/batches.ts`
- `scripts/migrate-farm-records.mjs`
- `tests/unit/farm.test.ts`

## Sale return and credit-note slice

- `app/api/sales/[saleId]/returns/route.ts`
- `app/dashboard/sales/[saleId]/return-form.tsx`
- `lib/validation/sale-return.ts`
- `migrations/0009-sale-returns.ts`
- `modules/shop/return-math.ts`
- `modules/shop/returns.ts`
- `scripts/migrate-sale-returns.mjs`
- `tests/unit/sale-return.test.ts`

## Supplier purchase return slice

- `app/api/purchases/[purchaseId]/returns/route.ts`
- `app/dashboard/purchases/[purchaseId]/page.tsx`
- `app/dashboard/purchases/[purchaseId]/return-form.tsx`
- `lib/validation/purchase-return.ts`
- `migrations/0010-purchase-returns.ts`
- `modules/purchasing/return-math.ts`
- `modules/purchasing/returns.ts`
- `scripts/migrate-purchase-returns.mjs`
- `tests/unit/purchase-return.test.ts`

## Shared application, sync, accounting, and documentation updates

- `app/api/auth/setup/route.ts`
- `app/dashboard/purchases/purchase-table.tsx`
- `app/api/sales/route.ts`
- `app/dashboard/sales/[saleId]/page.tsx`
- `app/dashboard/sales/page.tsx`
- `docs/ACCOUNTING-RULES.md`
- `docs/ADMIN-GUIDE.md`
- `docs/API-DOCUMENTATION.md`
- `docs/FILE-INVENTORY.md`
- `docs/USER-GUIDE.md`
- `docs/IMPLEMENTATION-STATUS.md`
- `docs/INVENTORY-COSTING.md`
- `docs/DATABASE-SCHEMA.md`
- `docs/TESTING.md`
- `docs/OFFLINE-ARCHITECTURE.md`
- `README.md`
- `docs/REQUIREMENTS-TRACEABILITY.md`
- `docs/SECURITY.md`
- `docs/REQUIREMENTS.md`
- `docs/SECURITY.md`
- `docs/SYNCHRONIZATION-PROTOCOL.md`
- `docs/SYSTEM-ARCHITECTURE.md`
- `lib/offline/outbox.ts`
- `lib/offline/sync-batch.ts`
- `lib/offline/sync-client.ts`
- `migrations/README.md`
- `modules/inventory/movements.ts`
- `modules/accounting/statement-reader.ts`
- `modules/synchronization/push.ts`
- `modules/shop/sales.ts`
- `scripts/create-super-admin.mjs`

## Environment-configured first-owner login

### Added

- `lib/auth/environment-owner.ts`
- `lib/auth/initial-workspace.ts`
- `tests/unit/auth-login-route.test.ts`
- `tests/unit/environment-owner.test.ts`
- `tests/unit/initial-workspace.test.ts`

### Updated

- `.env.example`
- `app/api/auth/login/route.ts`
- `app/api/auth/setup/route.ts`
- `docs/ADMIN-GUIDE.md`
- `docs/API-DOCUMENTATION.md`
- `docs/DEPLOYMENT.md`
- `docs/FILE-INVENTORY.md`
- `docs/IMPLEMENTATION-STATUS.md`
- `docs/REQUIREMENTS-TRACEABILITY.md`
- `docs/SECURITY.md`
- `docs/TESTING.md`
- `docs/USER-GUIDE.md`
- `migrations/0014-cash-sessions.ts`
- `scripts/create-super-admin.mjs`
- `README.md`

The optional environment credential pair can initialize the first owner on a clean database through `/api/auth/login`, then uses the stored scrypt hash for all future logins. Initialization shares the setup-token transaction path, checks for existing records, and seeds cash registers inside the transaction. The helper script verifies login without requesting setup tokens. No database was connected or initialized during this implementation.

## ERP workspace and navigation refresh

### Added

- `app/dashboard/app-navigation.tsx`
- `app/dashboard/connection-status.tsx`
- `app/dashboard/dashboard-frame.tsx`
- `app/dashboard/loading.tsx`
- `app/erp.css`

### Updated

- `app/dashboard/layout.tsx`
- `app/dashboard/page.tsx`
- `app/dashboard/cash-registers/page.tsx`
- `app/dashboard/customers/page.tsx`
- `app/dashboard/customers/[customerId]/page.tsx`
- `app/dashboard/farm/page.tsx`
- `app/dashboard/inventory/page.tsx`
- `app/dashboard/inventory/adjustments/page.tsx`
- `app/dashboard/inventory/transfers/page.tsx`
- `app/dashboard/pos/page.tsx`
- `app/dashboard/products/page.tsx`
- `app/dashboard/purchases/page.tsx`
- `app/dashboard/purchases/[purchaseId]/page.tsx`
- `app/dashboard/sales/page.tsx`
- `app/dashboard/sales/[saleId]/page.tsx`
- `app/dashboard/service/page.tsx`
- `app/dashboard/service/calendar/page.tsx`
- `app/dashboard/service/contracts/page.tsx`
- `app/dashboard/service/locations/page.tsx`
- `app/dashboard/suppliers/page.tsx`
- `app/dashboard/suppliers/[supplierId]/page.tsx`
- `app/dashboard/users/page.tsx`
- `app/layout.tsx`
- `lib/auth/current-user.ts`
- `docs/IMPLEMENTATION-STATUS.md`
- `docs/FILE-INVENTORY.md`
- `docs/USER-GUIDE.md`

The change consolidates navigation, removes page-local sidebar markup, adds route loading feedback, and memoizes the repeated server-side user lookup per render request. It does not change database schemas or business records.

## Bidirectional sync and registered device authorization (this delivery)

### Added

- `app/api/sync/bootstrap/route.ts`
- `app/api/sync/conflicts/route.ts`
- `app/api/sync/pull/route.ts`
- `app/api/sync/status/route.ts`
- `modules/synchronization/bootstrap.ts`
- `modules/synchronization/cursor.ts`
- `modules/synchronization/pull.ts`
- `modules/synchronization/read.ts`
- `modules/synchronization/devices.ts`
- `modules/inventory/history.ts`
- `tests/unit/sync-cursor.test.ts`
- `tests/unit/sync-devices.test.ts`
- `tests/unit/inventory-history.test.ts`
- `migrations/0011-sync-conflicts.ts`
- `scripts/migrate-sync-conflicts.mjs`
- `migrations/0012-sync-devices.ts`
- `scripts/migrate-sync-devices.mjs`
- `migrations/0013-inventory-history.ts`
- `scripts/migrate-inventory-history.mjs`
- `app/api/sync/devices/register/route.ts`
- `app/api/admin/devices/route.ts`
- `app/api/admin/devices/[deviceId]/route.ts`
- `app/dashboard/users/device-admin.tsx`

### Updated

- `app/api/auth/setup/route.ts`
- `app/api/sync/push/route.ts`
- `app/dashboard/customers/customer-form.tsx`
- `app/dashboard/customers/customer-table.tsx`
- `app/dashboard/customers/page.tsx`
- `app/dashboard/inventory/adjustment-workspace.tsx`
- `app/dashboard/inventory/adjustments/page.tsx`
- `app/dashboard/inventory/transfer-workspace.tsx`
- `app/dashboard/inventory/transfers/page.tsx`
- `app/dashboard/layout.tsx`
- `app/dashboard/outbox-sync.tsx`
- `app/dashboard/payments/payment-form.tsx`
- `app/dashboard/pos/pos-workspace.tsx`
- `app/dashboard/products/page.tsx`
- `app/dashboard/products/product-form.tsx`
- `app/dashboard/products/product-table.tsx`
- `app/dashboard/purchases/[purchaseId]/return-form.tsx`
- `app/dashboard/purchases/page.tsx`
- `app/dashboard/purchases/purchase-form.tsx`
- `app/dashboard/purchases/purchase-table.tsx`
- `app/dashboard/sales/[saleId]/return-form.tsx`
- `app/dashboard/users/page.tsx`
- `app/dashboard/inventory/page.tsx`
- `app/application.css`
- `docs/API-DOCUMENTATION.md`
- `docs/ACCOUNTING-RULES.md`
- `docs/DATABASE-SCHEMA.md`
- `docs/INVENTORY-COSTING.md`
- `docs/REQUIREMENTS.md`
- `docs/IMPLEMENTATION-STATUS.md`
- `docs/FILE-INVENTORY.md`
- `docs/OFFLINE-ARCHITECTURE.md`
- `docs/REQUIREMENTS-TRACEABILITY.md`
- `docs/SECURITY.md`
- `docs/SYSTEM-ARCHITECTURE.md`
- `docs/SYNCHRONIZATION-PROTOCOL.md`
- `docs/TESTING.md`
- `lib/auth/permissions.ts`
- `lib/offline/database.ts`
- `lib/offline/outbox.ts`
- `lib/offline/sync-batch.ts`
- `lib/offline/sync-client.ts`
- `lib/validation/sync.ts`
- `migrations/README.md`
- `package.json`
- `modules/synchronization/push.ts`
- `tests/unit/offline.test.ts`

The synchronization, device, and inventory-history files in this inventory are delivered across the current updates on this branch. `AGENTS.md` has an unrelated pre-existing workspace modification and is intentionally excluded.

## Cash register online workflow (current partial delivery)

### Added

- `app/api/cash-sessions/route.ts`
- `app/dashboard/cash-registers/page.tsx`
- `app/dashboard/cash-registers/cash-register-workspace.tsx`
- `migrations/0014-cash-sessions.ts`
- `migrations/0015-cash-overage-account.ts`
- `scripts/migrate-cash-sessions.mjs`
- `scripts/migrate-cash-overage-account.mjs`
- `modules/accounting/cash-sessions.ts`
- `tests/unit/cash-sessions.test.ts`

### Updated

- `app/api/auth/setup/route.ts`
- `app/api/sales/route.ts`
- `app/dashboard/pos/page.tsx`
- `app/dashboard/pos/pos-workspace.tsx`
- `app/records.css`
- `docs/ACCOUNTING-RULES.md`
- `docs/API-DOCUMENTATION.md`
- `docs/DATABASE-SCHEMA.md`
- `docs/FILE-INVENTORY.md`
- `docs/IMPLEMENTATION-STATUS.md`
- `docs/REQUIREMENTS-TRACEABILITY.md`
- `docs/USER-GUIDE.md`
- `lib/auth/permissions.ts`
- `lib/validation/sale.ts`
- `migrations/README.md`
- `modules/shop/sales.ts`
- `modules/synchronization/push.ts`
- `package.json`
- `tests/unit/permissions.test.ts`
- `app/api/payments/customer/route.ts`
- `app/api/payments/supplier/route.ts`
- `app/dashboard/customers/page.tsx`
- `app/dashboard/suppliers/page.tsx`
- `app/dashboard/payments/payment-form.tsx`
- `lib/validation/payment.ts`
- `modules/accounting/payments.ts`
- `tests/unit/payment-validation.test.ts`
- `lib/offline/outbox.ts`
- `tests/unit/offline.test.ts`
- `docs/OFFLINE-ARCHITECTURE.md`
- `docs/TESTING.md`
- `migrations/README.md`
- `scripts/migrate-cash-sessions.mjs`

The cash-session workflow is online-only for cash drawer updates. It covers cash POS sales, cash paid at goods receipt, customer receipts, supplier payments, customer refunds, supplier purchase-return refunds, drawer open/close, bank transfers, petty-cash expenses, variance approval, and corresponding journal postings. Cash refunds are not queued offline. Before close, the UI syncs and checks unresolved cash operations in the current browser, including cash purchases and purchase returns and retained conflicts. Owners can reassign open sessions to another active browser of the same cashier with an append-only audit event. The server cannot inspect pending outboxes on other devices, so multi-device close safety, daily reports, and Mongo/API/browser acceptance remain open. Migrations 0014–0016 have not been run against an existing database. Migration 0015 adds account 4300 without rewriting any past journals; historical cash-overage postings need accountant review if they exist.

## Registered-browser cash-session binding (this delivery)

### Added

- `lib/security/cash-session-device.ts`

### Updated

- `app/api/cash-sessions/route.ts`
- `app/api/payments/customer/route.ts`
- `app/api/payments/supplier/route.ts`
- `app/api/purchases/route.ts`
- `app/api/purchases/[purchaseId]/returns/route.ts`
- `app/api/sales/route.ts`
- `app/api/sales/[saleId]/returns/route.ts`
- `app/dashboard/cash-registers/cash-register-workspace.tsx`
- `app/dashboard/payments/payment-form.tsx`
- `app/dashboard/pos/pos-workspace.tsx`
- `app/dashboard/purchases/purchase-form.tsx`
- `app/dashboard/purchases/[purchaseId]/return-form.tsx`
- `app/dashboard/sales/[saleId]/return-form.tsx`
- `docs/API-DOCUMENTATION.md`
- `docs/DATABASE-SCHEMA.md`
- `docs/FILE-INVENTORY.md`
- `docs/IMPLEMENTATION-STATUS.md`
- `docs/OFFLINE-ARCHITECTURE.md`
- `docs/REQUIREMENTS-TRACEABILITY.md`
- `docs/ROLLBACK-PLAN.md`
- `docs/SECURITY.md`
- `docs/TESTING.md`
- `docs/USER-GUIDE.md`
- `lib/offline/sync-client.ts`
- `modules/accounting/cash-sessions.ts`
- `modules/accounting/payments.ts`
- `modules/purchasing/receive.ts`
- `modules/purchasing/returns.ts`
- `modules/shop/returns.ts`
- `modules/shop/sales.ts`
- `modules/synchronization/push.ts`
- `tests/unit/cash-sessions.test.ts`

Session `deviceId` and entry metadata are additive, so no migration or bulk rewrite is required. Existing open sessions are lazily assigned to the first valid registered browser that uses or closes them. Device IDs are spoofable; this update does not provide cryptographic identity or another-device outbox visibility. Rollback must leave session and device metadata intact. `AGENTS.md` has an unrelated local modification and remains excluded.

## Owner cash-session browser recovery (this delivery)

### Added

- `migrations/0016-cash-session-device-recovery.ts`
- `scripts/migrate-cash-session-device-recovery.mjs`
- `tests/unit/cash-session-recovery.test.ts`

### Updated

- `app/api/auth/setup/route.ts`
- `app/api/cash-sessions/route.ts`
- `app/dashboard/cash-registers/page.tsx`
- `app/dashboard/cash-registers/cash-register-workspace.tsx`
- `docs/API-DOCUMENTATION.md`
- `docs/DATABASE-SCHEMA.md`
- `docs/FILE-INVENTORY.md`
- `docs/IMPLEMENTATION-STATUS.md`
- `docs/OFFLINE-ARCHITECTURE.md`
- `docs/REQUIREMENTS-TRACEABILITY.md`
- `docs/ROLLBACK-PLAN.md`
- `docs/SECURITY.md`
- `docs/TESTING.md`
- `docs/USER-GUIDE.md`
- `migrations/README.md`
- `modules/accounting/cash-sessions.ts`
- `package.json`
- `tests/unit/permissions.test.ts`

An owner may reassign an open session to an active browser already registered to the same cashier. Session binding and an append-only `cash_session_events` audit record update in one transaction; the event uses its MongoDB `_id` for idempotency. Migration 0016 adds audit history and close-date lookup indexes and has not been run against an existing database. The operation does not change cash totals or accounting entries. Device IDs remain spoofable, and cross-device unsent-outbox detection remains open.

## Daily cash close report (this delivery)

### Added

- `lib/financial/cash-session.ts`
- `modules/accounting/cash-session-report.ts`
- `tests/unit/cash-session-report.test.ts`

### Updated

- `app/dashboard/cash-registers/page.tsx`
- `app/dashboard/cash-registers/cash-register-workspace.tsx`
- `docs/ACCOUNTING-RULES.md`
- `docs/API-DOCUMENTATION.md`
- `docs/DATABASE-SCHEMA.md`
- `docs/FILE-INVENTORY.md`
- `docs/IMPLEMENTATION-STATUS.md`
- `migrations/README.md`
- `docs/REQUIREMENTS-TRACEABILITY.md`
- `docs/TESTING.md`
- `docs/USER-GUIDE.md`
- `migrations/0016-cash-session-device-recovery.ts`
- `migrations/README.md`
- `modules/accounting/cash-sessions.ts`
- `scripts/migrate-cash-session-device-recovery.mjs`

The report filters closed/review-required sessions by close date in Asia/Colombo and optionally by division for managers/owners. It totals expected cash, counted cash, differences, and sessions awaiting approval with decimal-safe math. It attributes the complete shift to its close date because individual drawer movements do not yet have transaction-level cash-session rollups. Migration 0016 adds a `closedAt` lookup index; it is backup-gated and has not been run.

## Purchase cash-session linkage (current slice)

### Updated

- `app/api/purchases/route.ts`
- `app/api/purchases/[purchaseId]/returns/route.ts`
- `app/api/cash-sessions/route.ts`
- `app/dashboard/cash-registers/cash-register-workspace.tsx`
- `app/dashboard/cash-registers/page.tsx`
- `app/dashboard/purchases/[purchaseId]/page.tsx`
- `app/dashboard/purchases/[purchaseId]/return-form.tsx`
- `app/dashboard/purchases/page.tsx`
- `app/dashboard/purchases/purchase-form.tsx`
- `docs/ACCOUNTING-RULES.md`
- `docs/API-DOCUMENTATION.md`
- `docs/ACCOUNTING-RULES.md`
- `docs/DATABASE-SCHEMA.md`
- `docs/FILE-INVENTORY.md`
- `docs/IMPLEMENTATION-STATUS.md`
- `docs/OFFLINE-ARCHITECTURE.md`
- `docs/REQUIREMENTS-TRACEABILITY.md`
- `docs/ROLLBACK-PLAN.md`
- `docs/SYNCHRONIZATION-PROTOCOL.md`
- `docs/SYNCHRONIZATION-PROTOCOL.md`
- `docs/TESTING.md`
- `docs/USER-GUIDE.md`
- `lib/offline/outbox.ts`
- `lib/validation/purchase.ts`
- `lib/validation/purchase-return.ts`
- `modules/accounting/cash-sessions.ts`
- `modules/purchasing/receive.ts`
- `modules/purchasing/returns.ts`
- `tests/unit/cash-sessions.test.ts`
- `tests/unit/offline.test.ts`
- `tests/unit/purchase-validation.test.ts`
- `tests/unit/purchase-return.test.ts`

No migration is required: purchase session references and the supplier-return cash total are additive, and MongoDB initializes that total on its first increment. No existing purchase, return, or cash-session records were rewritten. Rollback guidance is in `ROLLBACK-PLAN.md`. Current-browser pre-close checks include queued cash purchases and returns; cross-device reconciliation remains open.

## Fish-farm tank and pond register (current slice)

### Added

- `app/api/farm/tanks/route.ts`
- `app/api/farm/tanks/[tankId]/route.ts`
- `migrations/0017-farm-infrastructure.ts`
- `modules/farm/tanks.ts`
- `scripts/migrate-farm-infrastructure.mjs`
- `tests/unit/farm-tanks.test.ts`

### Updated

- `app/api/auth/setup/route.ts`
- `app/api/farm/batches/route.ts`
- `app/dashboard/farm/farm-workspace.tsx`
- `app/dashboard/farm/page.tsx`
- `docs/ADMIN-GUIDE.md`
- `docs/API-DOCUMENTATION.md`
- `docs/ASSUMPTIONS.md`
- `docs/DATABASE-SCHEMA.md`
- `docs/FILE-INVENTORY.md`
- `docs/IMPLEMENTATION-STATUS.md`
- `docs/OFFLINE-ARCHITECTURE.md`
- `docs/REQUIREMENTS-TRACEABILITY.md`
- `docs/ROLLBACK-PLAN.md`
- `docs/SYNCHRONIZATION-PROTOCOL.md`
- `docs/TESTING.md`
- `docs/USER-GUIDE.md`
- `lib/offline/database.ts`
- `lib/offline/outbox.ts`
- `lib/validation/farm.ts`
- `lib/validation/sync.ts`
- `migrations/README.md`
- `modules/farm/batches.ts`
- `modules/synchronization/push.ts`
- `modules/synchronization/read.ts`
- `package.json`

The farm page now supports tank/pond creation, litres capacity metadata, active/maintenance/inactive status, append-only status history, and tracked current fish counts for batches created with a tank ID. Production and mortality adjust tank counts within the same MongoDB transaction as batch/event writes. Tank creation, production, and mortality are queued offline and synchronize in order; status updates remain online-only. Migration 0017 creates indexes and records its version without rewriting existing batch labels or quantities. No database write or migration was run. Fish transfers, feeding, growth, treatment, harvest, farm sales, and biological costing remain incomplete.

## Aquarium-service job and technician workflow (current slice)

### Added

- `app/api/service/jobs/route.ts`
- `app/api/service/jobs/[jobId]/route.ts`
- `app/dashboard/service/page.tsx`
- `app/dashboard/service/service-workspace.tsx`
- `docs/OFFLINE-CAPABILITY-MATRIX.md`
- `lib/http/service-job-error.ts`
- `lib/validation/service.ts`
- `migrations/0018-service-jobs.ts`
- `modules/service/jobs.ts`
- `scripts/migrate-service-jobs.mjs`
- `tests/unit/service-jobs.test.ts`
- `tests/unit/sync-read.test.ts`

### Updated

- `app/api/auth/setup/route.ts`
- `app/api/sync/push/route.ts`
- `app/dashboard/page.tsx`
- `app/records.css`
- `docs/ADMIN-GUIDE.md`
- `docs/API-DOCUMENTATION.md`
- `docs/ASSUMPTIONS.md`
- `docs/DATABASE-SCHEMA.md`
- `docs/FILE-INVENTORY.md`
- `docs/IMPLEMENTATION-STATUS.md`
- `docs/OFFLINE-ARCHITECTURE.md`
- `docs/REQUIREMENTS-TRACEABILITY.md`
- `docs/ROLLBACK-PLAN.md`
- `docs/SYNCHRONIZATION-PROTOCOL.md`
- `docs/TESTING.md`
- `docs/USER-GUIDE.md`
- `lib/offline/database.ts`
- `lib/offline/outbox.ts`
- `lib/offline/sync-client.ts`
- `migrations/README.md`
- `modules/synchronization/push.ts`
- `modules/synchronization/read.ts`
- `package.json`
- `tests/unit/offline.test.ts`

Job writes and append-only event history share a MongoDB transaction. Migration 0018 is additive, repeatable, and backup-gated for existing databases; it has not been run. Job commands can queue offline for later server validation, but contracts, recurring billing/visits, charges, products/materials, expenses, photos, invoices/payments, profitability, and full acceptance remain incomplete.

## Aquarium-service locations and contract terms (current slice)

### Added

- `app/api/service/locations/route.ts`
- `app/api/service/locations/[locationId]/route.ts`
- `app/api/service/contracts/route.ts`
- `app/api/service/contracts/[contractId]/route.ts`
- `app/dashboard/service/locations/page.tsx`
- `app/dashboard/service/locations/location-workspace.tsx`
- `app/dashboard/service/contracts/page.tsx`
- `app/dashboard/service/contracts/contract-workspace.tsx`
- `app/dashboard/service/service-section-tabs.tsx`
- `lib/http/service-contract-error.ts`
- `lib/timezone.ts`
- `lib/validation/service-contracts.ts`
- `migrations/0019-service-contracts.ts`
- `modules/service/contracts.ts`
- `scripts/migrate-service-contracts.mjs`
- `tests/unit/service-contracts.test.ts`

### Updated

- `app/api/auth/setup/route.ts`
- `app/dashboard/service/page.tsx`
- `app/records.css`
- `docs/ADMIN-GUIDE.md`
- `docs/API-DOCUMENTATION.md`
- `docs/ASSUMPTIONS.md`
- `docs/DATABASE-SCHEMA.md`
- `docs/FILE-INVENTORY.md`
- `docs/IMPLEMENTATION-STATUS.md`
- `docs/OFFLINE-ARCHITECTURE.md`
- `docs/OFFLINE-CAPABILITY-MATRIX.md`
- `docs/REQUIREMENTS-TRACEABILITY.md`
- `docs/ROLLBACK-PLAN.md`
- `docs/SYNCHRONIZATION-PROTOCOL.md`
- `docs/TESTING.md`
- `docs/USER-GUIDE.md`
- `migrations/README.md`
- `package.json`
- `tests/unit/service-contracts.test.ts`

Locations and contract terms are owner/manager-only online administration; service-job queueing remains the only offline service slice. Jobs can reference a saved site and the server snapshots its current name/address after revalidating the active customer/site relationship. Contract fee/cadence terms do not create invoices or balances. Migrations 0019–0020 are additive and backup-gated for existing databases; no database migration or deployment has been run.

## Aquarium-service job linkage to saved sites (current slice)

### Added

- `migrations/0020-service-job-locations.ts`
- `scripts/migrate-service-job-locations.mjs`

### Updated

- `app/api/auth/setup/route.ts`
- `app/api/service/jobs/route.ts`
- `app/dashboard/service/page.tsx`
- `app/dashboard/service/service-workspace.tsx`
- `docs/ADMIN-GUIDE.md`
- `docs/API-DOCUMENTATION.md`
- `docs/DATABASE-SCHEMA.md`
- `docs/FILE-INVENTORY.md`
- `docs/IMPLEMENTATION-STATUS.md`
- `docs/OFFLINE-ARCHITECTURE.md`
- `docs/OFFLINE-CAPABILITY-MATRIX.md`
- `docs/REQUIREMENTS-TRACEABILITY.md`
- `docs/ROLLBACK-PLAN.md`
- `docs/SYNCHRONIZATION-PROTOCOL.md`
- `docs/TESTING.md`
- `docs/USER-GUIDE.md`
- `lib/http/service-job-error.ts`
- `lib/validation/service.ts`
- `migrations/README.md`
- `modules/service/jobs.ts`
- `modules/synchronization/read.ts`
- `package.json`
- `tests/unit/service-jobs.test.ts`
- `tests/unit/sync-read.test.ts`

Owner/manager job forms can select an active saved site for a shared customer; field staff still receive only assigned job projections. The site name and address come from current server data, including when the job was queued offline. Migration 0020 adds the site/schedule/status lookup index only and has not been run.

## Read-only aquarium service calendar (current slice)

### Added

- `app/dashboard/service/calendar/page.tsx`
- `lib/service/calendar.ts`
- `tests/unit/service-calendar.test.ts`

### Updated

- `app/dashboard/service/page.tsx`
- `app/dashboard/service/service-section-tabs.tsx`
- `app/dashboard/service/service-workspace.tsx`
- `app/records.css`
- `lib/timezone.ts`
- `docs/FILE-INVENTORY.md`
- `docs/IMPLEMENTATION-STATUS.md`
- `docs/OFFLINE-CAPABILITY-MATRIX.md`
- `docs/REQUIREMENTS-TRACEABILITY.md`
- `docs/TESTING.md`
- `docs/USER-GUIDE.md`

The calendar reads only scheduled service jobs, uses a Monday-first six-week grid and Asia/Colombo date boundaries, scopes technician views to assigned jobs, and links to the existing job workspace. It has no recurrence or direct editing and needs a live connection. No migration or database write is included.

## Service material issue and job-cost slice

### Added

- `app/api/service/jobs/[jobId]/materials/route.ts`
- `lib/validation/service-materials.ts`
- `migrations/0021-service-material-issues.ts`
- `modules/service/materials.ts`
- `scripts/migrate-service-materials.mjs`
- `tests/unit/service-materials.test.ts`

### Updated

- `app/api/auth/setup/route.ts`
- `app/api/service/jobs/[jobId]/route.ts`
- `app/api/service/jobs/route.ts`
- `app/dashboard/service/page.tsx`
- `app/dashboard/service/service-workspace.tsx`
- `app/records.css`
- `docs/ACCOUNTING-RULES.md`
- `docs/ADMIN-GUIDE.md`
- `docs/API-DOCUMENTATION.md`
- `docs/DATABASE-SCHEMA.md`
- `docs/FILE-INVENTORY.md`
- `docs/IMPLEMENTATION-STATUS.md`
- `docs/OFFLINE-ARCHITECTURE.md`
- `docs/OFFLINE-CAPABILITY-MATRIX.md`
- `docs/REQUIREMENTS-TRACEABILITY.md`
- `docs/ROLLBACK-PLAN.md`
- `docs/SYNCHRONIZATION-PROTOCOL.md`
- `docs/TESTING.md`
- `docs/USER-GUIDE.md`
- `lib/offline/database.ts`
- `lib/offline/outbox.ts`
- `lib/offline/sync-client.ts`
- `migrations/README.md`
- `modules/service/jobs.ts`
- `modules/synchronization/push.ts`
- `modules/synchronization/read.ts`
- `package.json`
- `tests/unit/sync-read.test.ts`

Authorized service roles can issue a stocked product from the Aquarium Service location to an assigned, non-terminal job. The server revalidates job, product, unit precision, and available stock, then writes the issue, movement, job cost/event, and a single weighted-average inventory/COGS posting in one transaction. The open service workspace can queue issues offline; sync uses the same idempotent issue ID and revalidates stock. Cost data is omitted from technician responses/projections. Migration 0021 adds indexes only and has not been run. Account mapping, database/API/browser acceptance, and the rest of the service plan remain open.

## POS barcode lookup and keyboard navigation

### Added

- `lib/shop/pos-search.ts`
- `tests/unit/pos-search.test.ts`

### Updated

- `app/dashboard/pos/page.tsx`
- `app/dashboard/pos/pos-workspace.tsx`
- `app/records.css`
- `docs/FILE-INVENTORY.md`
- `docs/IMPLEMENTATION-STATUS.md`
- `docs/REQUIREMENTS-TRACEABILITY.md`
- `docs/TESTING.md`
- `docs/USER-GUIDE.md`

The POS product list now includes barcode and category values. It supports category selection, text search across name/SKU/barcode, exact scanner-entry handling, and keyboard shortcuts for focusing search, selecting a customer, and submitting a bill. No database migration is required. Scanner hardware/browser acceptance and the rest of the POS plan remain open.

## Product maintenance and price history

### Added

- `app/api/products/[productId]/route.ts`
- `migrations/0022-product-history.ts`
- `modules/catalog/products.ts`
- `lib/catalog/duplicate-product.ts`
- `scripts/migrate-product-history.mjs`
- `tests/unit/product-update.test.ts`
- `tests/unit/product-duplicate.test.ts`

### Updated

- `app/api/products/route.ts`
- `app/api/products/[productId]/route.ts`
- `app/dashboard/products/product-form.tsx`
- `app/api/auth/setup/route.ts`
- `app/dashboard/products/page.tsx`
- `app/dashboard/products/product-table.tsx`
- `app/records.css`
- `docs/ADMIN-GUIDE.md`
- `docs/API-DOCUMENTATION.md`
- `docs/DATABASE-SCHEMA.md`
- `docs/FILE-INVENTORY.md`
- `docs/IMPLEMENTATION-STATUS.md`
- `docs/OFFLINE-ARCHITECTURE.md`
- `docs/OFFLINE-CAPABILITY-MATRIX.md`
- `docs/REQUIREMENTS-TRACEABILITY.md`
- `docs/ROLLBACK-PLAN.md`
- `docs/SYNCHRONIZATION-PROTOCOL.md`
- `docs/TESTING.md`
- `docs/USER-GUIDE.md`
- `lib/catalog/duplicate-product.ts`
- `lib/validation/product.ts`
- `modules/catalog/products.ts`
- `modules/synchronization/push.ts`
- `modules/synchronization/read.ts`
- `tests/unit/product-duplicate.test.ts`
- `tests/unit/product-update.test.ts`
- `tests/unit/sync-read.test.ts`
- `lib/offline/database.ts`
- `lib/offline/outbox.ts`
- `lib/offline/sync-client.ts`
- `lib/validation/product.ts`
- `lib/validation/sync.ts`
- `migrations/README.md`
- `modules/synchronization/push.ts`
- `package.json`

Product managers can edit catalogue fields, prices, minimum stock, and active state. Changes are revision-checked, append audit events, and retain price history. Product duplication creates a new catalogue record with a new SKU and no copied stock or movement history. The editor cannot change purchase cost, unit, or stock-tracking behavior; wholesale changes require accounting permission. `product.update` and product creation/duplication use the encrypted offline outbox and server validation. Migration 0022 adds repeatable event/history indexes and migration history only; existing workspaces require `npm run migrate:product-history -- --backup-verified` after a verified restorable backup. No database migration, business-data write, or deployment was run for the product-maintenance slice. Full-catalog export pagination, bulk edits, variations, images, barcode assignment, EAN/UPC and thermal-label support, and manager conflict-resolution UX remain incomplete.

## Product category management

### Added

- `app/api/catalog/categories/route.ts`
- `app/dashboard/products/category-manager.tsx`
- `migrations/0023-catalog-categories.ts`
- `modules/catalog/categories.ts`
- `scripts/migrate-catalog-categories.mjs`
- `tests/unit/catalog-categories.test.ts`

### Updated

- `app/api/auth/setup/route.ts`
- `app/api/products/[productId]/route.ts`
- `app/api/products/route.ts`
- `app/dashboard/products/page.tsx`
- `app/dashboard/products/product-table.tsx`
- `docs/API-DOCUMENTATION.md`
- `docs/DATABASE-SCHEMA.md`
- `docs/FILE-INVENTORY.md`
- `docs/IMPLEMENTATION-STATUS.md`
- `docs/OFFLINE-ARCHITECTURE.md`
- `docs/OFFLINE-CAPABILITY-MATRIX.md`
- `docs/REQUIREMENTS-TRACEABILITY.md`
- `docs/ROLLBACK-PLAN.md`
- `docs/SYNCHRONIZATION-PROTOCOL.md`
- `docs/TESTING.md`
- `docs/USER-GUIDE.md`
- `lib/validation/product.ts`
- `migrations/README.md`
- `modules/catalog/products.ts`
- `modules/synchronization/push.ts`
- `modules/synchronization/read.ts`
- `package.json`
- `tests/unit/product-update.test.ts`
- `tests/unit/sync-read.test.ts`

Category changes require `products.manage`, use a catalogue revision, and append an immutable event. Deactivation retains existing product values; new direct and synchronized products must use active categories. Category updates are online-only but distribute through the catalog configuration sync projection. Migration 0023 adds category-history indexes and must be applied to an existing workspace only after a verified restorable backup. No migration, data write, or deployment was run for this slice.

## Product barcode label printing

### Added

- `app/dashboard/products/barcode-label-tools.module.css`
- `app/dashboard/products/barcode-labels.module.css`
- `app/dashboard/products/barcode-print-sheet.tsx`
- `app/dashboard/products/code128-barcode.tsx`
- `app/barcode-print.css`
- `lib/catalog/code128.ts`
- `tests/unit/code128.test.ts`

### Updated

- `app/dashboard/products/product-table.tsx`
- `app/layout.tsx`
- `docs/FILE-INVENTORY.md`
- `docs/IMPLEMENTATION-STATUS.md`
- `docs/REQUIREMENTS-TRACEABILITY.md`
- `docs/TESTING.md`
- `docs/USER-GUIDE.md`

Product managers can select active products and print A4 cut sheets with one to 50 labels per product. Code 128 set B encodes the saved barcode or falls back to SKU; values must be printable ASCII and at most 24 characters so the fixed 70 mm labels remain scannable. Printing is client-side and makes no database writes. It does not assign barcodes or support EAN/UPC or dedicated thermal label stock. There is no migration or offline mutation; already cached products can be labeled while offline. Browser/printer and physical scanner acceptance remain outstanding.

## Product CSV export

### Added

- `app/api/products/export/route.ts`
- `tests/unit/products-export-route.test.ts`

### Updated

- `lib/catalog/product-csv.ts`
- `tests/unit/product-csv.test.ts`
- `app/dashboard/products/product-table.tsx`
- `app/records.css`
- `docs/FILE-INVENTORY.md`
- `docs/API-DOCUMENTATION.md`
- `docs/IMPLEMENTATION-STATUS.md`
- `docs/REQUIREMENTS-TRACEABILITY.md`
- `docs/TESTING.md`
- `docs/USER-GUIDE.md`

The Products table retains its visible-row export for offline and pending local products, and adds an authenticated `/api/products/export` download for every cloud product using a MongoDB cursor and one-row CSV streaming. The export uses a UTF-8 byte-order mark, quoted cells, escaped embedded quotes, and formula-safe values. Inactive products are omitted unless the user can manage products; purchase cost and wholesale fields require `accounting.read`, and supplier fields are excluded. The endpoint projects only exported fields and closes its cursor on completion, cancellation, or read error. Unit tests cover authentication, role filters, accounting-field projection, and cursor behavior; cloud export requires a live connection, while deployed API/browser-download acceptance remains outstanding. CSV import is documented in the next slice.

## Product CSV import

### Added

- `app/api/products/import/preview/route.ts`
- `app/api/products/imports/route.ts`
- `app/dashboard/products/product-importer.tsx`
- `lib/catalog/product-import.ts`
- `lib/validation/product-import.ts`
- `migrations/0024-catalog-imports.ts`
- `modules/catalog/product-import.ts`
- `scripts/migrate-catalog-imports.mjs`
- `tests/unit/product-import-domain.test.ts`
- `tests/unit/product-import.test.ts`
- `tests/unit/sync-batch.test.ts`

### Updated

- `app/api/auth/setup/route.ts`
- `app/dashboard/products/page.tsx`
- `docs/API-DOCUMENTATION.md`
- `docs/DATABASE-SCHEMA.md`
- `docs/FILE-INVENTORY.md`
- `docs/IMPLEMENTATION-STATUS.md`
- `docs/OFFLINE-ARCHITECTURE.md`
- `docs/OFFLINE-CAPABILITY-MATRIX.md`
- `docs/REQUIREMENTS-TRACEABILITY.md`
- `docs/ROLLBACK-PLAN.md`
- `docs/SYNCHRONIZATION-PROTOCOL.md`
- `docs/TESTING.md`
- `docs/USER-GUIDE.md`
- `lib/offline/database.ts`
- `lib/offline/outbox.ts`
- `lib/offline/sync-client.ts`
- `lib/validation/sync.ts`
- `migrations/README.md`
- `modules/synchronization/push.ts`
- `package.json`
- `tests/unit/offline.test.ts`

Product managers can download a template and preview UTF-8 CSV imports up to 1 MB and 100 products. The preview shows field/configuration errors, in-file repeated SKU/barcode values, cached duplicates, and server duplicates while online. Valid unique rows are saved locally as one encrypted operation; invalid row numbers and reasons are retained. Sync revalidates the full accepted subset and inserts every product plus a completed audit record in a MongoDB transaction. A server conflict writes none of the products. Audit rows retain the source filename/hash, actor/time, accepted row-to-product IDs, and skipped-line reasons; the UI shows the latest 10 completed imports. Migration 0024 adds only lookup indexes and version history, and existing databases require a verified backup before running `npm run migrate:catalog-imports -- --backup-verified`. No database migration, business-data write, or deployment was run for this slice. MongoDB integration, API, browser, and offline-network acceptance remain open.

## ERP access and offline workbench performance slice

### Updated

- `app/dashboard/app-navigation.tsx`
- `app/dashboard/dashboard-frame.tsx`
- `app/dashboard/logout-button.tsx`
- `app/dashboard/outbox-sync.tsx`
- `app/dashboard/pos/page.tsx`
- `app/dashboard/pos/pos-workspace.tsx`
- `app/erp.css`
- `app/login/login-form.tsx`
- `app/login/page.tsx`
- `app/offline/page.tsx`
- `app/page.tsx`
- `lib/offline/outbox.ts`
- `lib/offline/sync-client.ts`
- `modules/synchronization/bootstrap.ts`
- `public/sw.js`

### Added

- `app/offline/offline-workspace.tsx`
- `lib/offline/offline-auth.ts`

### Documentation updated

- `docs/API-DOCUMENTATION.md`
- `docs/FILE-INVENTORY.md`
- `docs/IMPLEMENTATION-STATUS.md`
- `docs/OFFLINE-ARCHITECTURE.md`
- `docs/OFFLINE-CAPABILITY-MATRIX.md`
- `docs/ROLLBACK-PLAN.md`
- `docs/SYSTEM-ARCHITECTURE.md`
- `docs/SYNCHRONIZATION-PROTOCOL.md`
- `docs/USER-GUIDE.md`

The login and public entry pages use the shared ERP palette and layout, and the payment form has aligned responsive fields. Normal sign-in records an active profile without a password or verifier; the static offline shell reuses the live dashboard frame and opens the encrypted workspace without a second sign-in. The live/offline navigation uses the same responsive sidebar and mobile module bar, and dashboard navigation falls back to the requested local workspace after a connection failure. The existing logout and sync controls clear the profile only after successful server sign-out or an intentional local lock. POS merges pending local products and customers. Reconnect clears pending retry delays, and the sync client skips a redundant status call. Bootstrap cursor advancement uses the pre-fetch page limit. This slice changes no MongoDB schema or business data; Atlas is not accessed. Local browser/offline acceptance remains required.

## Responsive ERP forms, owner branding, and invoice print (this delivery)

### Added

- `app/api/settings/icon/route.ts`
- `app/dashboard/settings/page.tsx`
- `app/dashboard/settings/settings-workspace.tsx`
- `app/erp-custom.css`
- `lib/settings/business-settings.ts`

### Updated

- `app/api/sales/route.ts`
- `app/dashboard/app-navigation.tsx`
- `app/dashboard/dashboard-frame.tsx`
- `app/dashboard/layout.tsx`
- `app/dashboard/products/page.tsx`
- `app/dashboard/products/product-form.tsx`
- `app/dashboard/purchases/[purchaseId]/page.tsx`
- `app/dashboard/sales/[saleId]/page.tsx`
- `app/layout.tsx`
- `app/manifest.ts`
- `app/offline/offline-workspace.tsx`
- `docs/API-DOCUMENTATION.md`
- `docs/DATABASE-SCHEMA.md`
- `docs/FILE-INVENTORY.md`
- `docs/OFFLINE-ARCHITECTURE.md`
- `docs/ROLLBACK-PLAN.md`
- `docs/USER-GUIDE.md`
- `lib/offline/database.ts`
- `lib/offline/outbox.ts`
- `lib/offline/sync-client.ts`
- `lib/validation/sync.ts`
- `modules/purchasing/receive.ts`
- `modules/shop/sales.ts`
- `modules/synchronization/push.ts`
- `modules/synchronization/read.ts`
- `package.json`

The shared record forms now use aligned responsive grids, and narrow screens use the same ERP module set with a compact bottom bar and expandable navigation. Owner settings persist locally in the existing encrypted outbox and sync against the existing `business_config` singleton with revision checks; they configure business identity, uploaded logo/signature/favicon, theme, operational defaults, and printed sales/purchase documents. Invoice views include business details, line items, totals, tenders, signature, and policy text, with paper and feed adjustments applied in print CSS. This delivery adds no MongoDB collection or migration and writes no production data. It does not add license management, attendance, customer-facing display, or full database import/export/demo-data actions because those workflows do not exist in this application slice. The production build, typecheck, lint, and unit suite passed; browser/device and printer-specific acceptance remain for the target devices.


## Stakeholder overview dashboard

### Added

- `app/api/dashboard/overview/route.ts`
- `app/dashboard/overview/overview-dashboard.tsx`
- `app/dashboard/overview/overview-trend-chart.tsx`
- `modules/dashboard/date-range.ts`
- `modules/dashboard/overview.ts`
- `modules/dashboard/types.ts`
- `tests/unit/dashboard-date-range.test.ts`

### Updated

- `app/dashboard/page.tsx`
- `app/dashboard/outbox-sync.tsx`
- `app/dashboard/farm/page.tsx`
- `app/dashboard/inventory/page.tsx`
- `app/dashboard/purchases/page.tsx`
- `app/dashboard/purchases/purchase-table.tsx`
- `app/dashboard/purchases/[purchaseId]/page.tsx`
- `app/dashboard/sales/page.tsx`
- `app/dashboard/sales/[saleId]/page.tsx`
- `app/dashboard/service/page.tsx`
- `app/offline/offline-workspace.tsx`
- `app/erp-custom.css`
- `public/sw.js`
- `docs/FILE-INVENTORY.md`
- `docs/IMPLEMENTATION-STATUS.md`
- `docs/ROLLBACK-PLAN.md`
- `docs/TESTING.md`

The dashboard aggregates authorized sales, goods received, balances, stock availability/value, farm counts, service workload, and recent activity. It supports date, division and location filters, prior-period comparison, chart and table drill-downs, CSV export, locally saved widget visibility, scheduled refresh, and an encrypted offline snapshot. Financial totals require both reporting and accounting permissions; operational tiles use the caller's module scope. Stock valuations include active tracked products only. Offline totals are explicitly marked as the last cloud snapshot and queued local work is shown separately. No MongoDB schema, index, migration, or business record changed.
