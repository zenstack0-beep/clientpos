# Implementation status

Project: Blue Water Aquarium Business Management System
Status: replacement foundation and core shop flows implemented; full system acceptance and production cutover are not complete.

## Implemented and locally verified

- Replaced the legacy Electron/static POS source tree with a Next.js App Router PWA configured for the existing Vercel project.
- Added responsive landing, login, first-owner setup, dashboard, product, customer, supplier, shop POS, purchase receiving, inventory summary, stock adjustment and transfer screens, sales history, printable invoice, and protected customer/supplier statement screens.
- Added scrypt password hashing, signed HTTP-only SameSite Strict sessions, login rate limiting, API role checks, and configurable route permissions.
- Added owner staff administration for built-in roles, account activation, last-owner protection, and session revocation on access changes.
- Added first-business setup with versioned migrations through `0017`, initial divisions and locations, chart of accounts, customer/supplier advance accounts, repeatable operational indexes, the staff-administration lock, the inventory gain account, farm batch/tank indexes, return accounts, synchronization indexes, and cash registers.
- Added product, customer, supplier, sale, purchase, customer payment, and supplier payment APIs with input validation and role authorization.
- Added transactional shop sale posting: price and discount authorization, stock issue and weighted-average cost, invoice numbering, customer credit checks, customer advances, journal entries, and idempotency.
- Added partial/full sale returns from invoice history with quantity/tender caps, original-cost inventory restoration, cash/card/bank refunds or customer credit notes, customer receivable/advance updates, balanced journal entries, immutable return records, and offline sync for non-cash returns. Cash refunds require the cashier's open session and are processed online only.
- Added transactional purchase receipt posting: stock receipt and weighted-average cost, supplier payable, supplier advance application, journal entries, and idempotency.
- Added partial/full supplier purchase returns from purchase invoices with received-quantity and original-tender caps, available-stock checks, carrying-value stock removal, cash/bank refunds or supplier credits, payable/advance updates, variance-account journal entries, immutable records, and offline synchronization. Bank refunds remain unverified.
- Added transactional customer receipts and supplier payments, FIFO invoice application, unapplied advances, journal posting, and exact-decimal running statements.
- Added role-scoped stock summary, same-division inventory transfers, single-product stock adjustments, append-only inventory movements, journal and ledger foundations. Transfers check available stock and preserve source weighted-average cost. Adjustments check reservations and offline allocations, retain a reason, post gain/shrinkage entries, and synchronize idempotently from the outbox.
- Added a location-filtered recent stock movement ledger to inventory, with explicit division/location scope and cost columns only for accounting roles. Migration 0013 adds its location/time lookup index.
- Added online cash register sessions across the Aquarium Shop, Fish Farm, and Aquarium Service default counters, with opening floats, one open session per cashier/counter, POS cash-sale linkage, cash paid during goods receiving, supplier cash-return refunds, cash customer receipts, cash supplier payments, customer cash refunds, drawer transfers/expenses with balanced journal entries, cash counts, idempotent close requests, and manager review for variances. New sessions are bound to the registered browser ID; direct cash APIs and sync push pass that ID, and other registered IDs are rejected. Browser IDs remain client-generated and spoofable, so this is not cryptographic device binding. Purchase cash portions require an open same-cashier/same-division session and reduce expected cash atomically; supplier cash-return refunds are online-only and increase it. Owners can reassign an open session to another active browser belonging to that cashier, with an append-only audit record. A daily report totals sessions by close date and division; it is not transaction-date cash accounting. Cross-device unsent-outbox reconciliation, detailed daily transaction reports, and database/browser acceptance remain incomplete. Migrations 0014–0016 are backup-gated for existing workspaces and have not been run.
- Added encrypted IndexedDB entity/outbox storage and push synchronization for product, customer, sale/return, purchase, customer/supplier payment, and inventory adjustment/transfer operations. Replayed requests are idempotent and server acknowledgements are stored locally.
- Added authenticated, role-filtered cloud bootstrap and resumable change-stream pull APIs, user-bound signed cursors, registered browser IDs checked by all sync endpoints, owner device review/revocation, per-user conflict/status endpoints, user-partitioned active IndexedDB storage, pending-local-write protection, Web Locks where supported, and exponential upload retry. Browser IDs are revocable allowlist keys, not cryptographic device credentials. Bootstrap pages are not a strict cross-request database snapshot; hard-delete tombstones and Atlas change-stream acceptance remain open.
- Added migrations `0011-sync-conflicts.ts`, `0012-sync-devices.ts`, `0013-inventory-history.ts`, `0014-cash-sessions.ts`, `0015-cash-overage-account.ts`, and `0016-cash-session-device-recovery.ts` with backup-gated migration scripts. None has been run against any existing database.
- Added a PWA manifest and a service worker that caches a small public shell only; authenticated pages and API responses are not cached.
- Added an initial fish-farm batch register for recording production and mortality counts. The authenticated UI, farm permission, Zod schemas, transaction-backed APIs, encrypted offline outbox push, idempotency, and additive indexes are connected. Monetary production and mortality costing remains disabled pending an approved accounting policy.
- Added a fish-farm tank/pond registry with physical volume in litres, active/maintenance/inactive status, append-only creation/status history, and tracked live-fish count. New production batches require an active tank; production increments and mortality decrements its count in the same transaction as the batch/event. Tank creation synchronizes from the offline outbox; tank status changes are online-only. Existing text labels are not linked automatically, litres are not a fish-density limit, and biological costing remains pending policy.

- The current synchronization/device/inventory-history, cash-session, cash-overage account, cash-session recovery, daily close report, and farm infrastructure slices are inventoried in `FILE-INVENTORY.md`. Existing databases need migrations 0011–0017, which must be applied only after verifying a restorable backup. No migration or database connection was performed for these slices.
- The sale-return slice and fish-farm files are documented in `REQUIREMENTS-TRACEABILITY.md`. The purchase-return slice adds `app/api/purchases/[purchaseId]/returns/route.ts`, `app/dashboard/purchases/[purchaseId]/page.tsx`, `app/dashboard/purchases/[purchaseId]/return-form.tsx`, `lib/validation/purchase-return.ts`, `modules/purchasing/returns.ts`, `modules/purchasing/return-math.ts`, `migrations/0010-purchase-returns.ts`, `scripts/migrate-purchase-returns.mjs`, and `tests/unit/purchase-return.test.ts`. It updates initial-setup migration wiring, supplier statements, offline outbox acknowledgement, and sync push. Existing-system migration must be run only after a verified restorable backup.
- Added requirements, architecture, API, accounting, costing, database, security, offline/sync, deployment, backup/recovery, rollback, admin, and user documentation.

Latest local checks are recorded in [TESTING.md](TESTING.md). Cash-session unit tests verify expected drawer math including refunds and cash-overage posting to account 4300, plus owner reassignment idempotency, same-cashier/active-browser restrictions, and preservation of drawer totals. Purchase validation covers the cash-session requirement for cash tender, and the offline suite verifies pre-close detection of pending cash purchases, sales/payments, and retained conflicts on the current browser. Device tests verify owner binding, revocation state, owner-only administration, and user-scoped browser IDs; inventory history tests verify location filtering and cost-field omission for non-accounting roles. Cursor/offline tests cover BSON watermark round trips, user/role/device binding, per-user outbox isolation, pending-write protection, and role-cache reset. Local checks do not cover MongoDB integration or deployed browser behavior.

## Not implemented or not accepted

- Remaining fish-farm workflows: species/grade catalogue, feeding, growth, treatment, batch/tank transfers, harvest, farm sales, production costing, mortality accounting, and farm reporting. Tank status updates are online-only; existing text-only labels remain unassigned. Quantity and tank-count operations are partial and not end-to-end accepted.
- Aquarium service workflows: contracts, recurring schedules, visits, checklists, materials, photos, and service invoices.
- Multi-product stock count sessions, reservation/allocation management, internal-use, return, and disposal workflows. Current adjustments and transfers affect one product per operation; transfers remain same-division.
- Purchase orders, sale voids/reversals, exchanges, offline cash close/pending-operation reconciliation, and transaction-date cash reports/exports. The cash-register page includes close-date session totals, but complete daily cash reconciliation remains open. Online cash session, drawer, customer receipt, supplier payment, and cash refund posting is a partial workflow. Sale and supplier purchase returns are implemented as partial workflows but still lack database/API/browser acceptance tests.
- Complete accounting workflows: expenses, cash/bank reconciliation, tax configuration, period close, aging alerts, profit/loss, balance sheet, and management reports.
- Custom role and permission administration, business settings, audit review, division configuration, device-bound cryptographic credentials, and detailed device activity/audit history.
- Full offline lifecycle: local login after restart, offline dashboard authorization, stock allocations, manager conflict resolution UI, fallback multi-tab locking, attachment handling, hard-delete tombstones, strict snapshot proof, local recovery export/import, and closed-app background sync. Pull endpoints and foreground client are implemented, but Atlas change-stream behavior has not been verified against the selected deployment.
- Object storage for invoices and service/farm attachments, notifications, recurring jobs, monitoring/alerting, automated backups, restore drills, and operational runbooks.
- MongoDB transaction integration tests, API integration tests, browser/e2e coverage, multi-device tests, and production acceptance/reconciliation.

## Complete production plan audit (2026-12-10)

The attached production implementation plan has been reviewed against the current source tree. It is a full multi-phase product build, not a completed feature request. The current implementation remains a replacement foundation and must not be represented as production-ready. Cash register support is a partial online slice; fish farm, aquarium service, complete finance/reporting, multi-device stock allocation, cryptographic device credentials, and full offline lifecycle remain incomplete. Server bootstrap and foreground pull are implemented, but have no Atlas/deployed acceptance and lack strict snapshot and hard-delete guarantees. Sale return posting is implemented only for source invoices that contain the original stock-tracking snapshot. No production deployment, external data migration, backup verification, or business acceptance was performed in this review.

The supplied plan's phases 1–21 remain the delivery order. Work now spans phases 6–15: device authorization is partial, inventory movement history is available online, cash sessions link supported cash workflows, and the farm now has a tank/pond registry with transactional counts for newly assigned production batches and mortality. Tank creation can sync offline; status changes require a connection. Browser IDs remain spoofable, cash transaction-date and cross-device reconciliation remain open, and farm biological costing is pending policy. Work on a phase must update [REQUIREMENTS-TRACEABILITY.md](REQUIREMENTS-TRACEABILITY.md), add tests for business-critical behavior, and preserve the production restrictions in this document. Shop sales, goods receipts, returns, fish-farm operations, and cash sessions remain partial and not end-to-end accepted. Production deployment remains blocked until the exact customer-owned target has an isolated database, verified backup and restore path, successful preview acceptance, and explicit approval for the production release.

## Production and data safety state

- The user approved replacing the existing repository and Vercel domain `clientpos.vercel.app`.
- Read-only inspection matched Vercel project `clientpos` to the local GitHub remote. No Vercel project settings, environment variables, domains, or deployments have been changed.
- The user selected the customer-owned Atlas deployment represented by local `.env.local`. A read-only ping to the dedicated `blue_water_aquarium_dev` namespace succeeded. No database writes or migrations were run.
- Existing Vercel `MONGODB_URI` values remain unread and unchanged. They must not be treated as the new Atlas URI.
- The production database has not been backed up or inspected. The source archive and verified Git bundle are not production-data backups.
- No preview or production deployment has been started. A production cutover requires completed functionality, a verified production-data export/restore plan, isolated database credentials per environment, and successful acceptance checks.

## Delivery update requirement

The replacement is a browser-based Next.js PWA configured for the existing Vercel project. Changes to the UI or server code require a web build/deployment after acceptance. The legacy Electron main/preload/updater files were removed; this repository no longer produces a standalone desktop installer, so there is no separate desktop package update path in the current replacement.

## Rollback and source backup

Before replacing the legacy source, a compressed source archive was created at `/private/tmp/retailpro-before-blue-water-20261210.tar.gz`, excluding secrets and generated dependencies. A full Git bundle was created and `git bundle verify` succeeded at `/private/tmp/retailpro-before-blue-water.bundle`. The workspace policy makes `.git` read-only, so no backup branch or tag was created. These backups preserve source only; see [BACKUP-RECOVERY.md](BACKUP-RECOVERY.md) and [ROLLBACK-PLAN.md](ROLLBACK-PLAN.md) for data/deployment requirements.

## Changed-file inventory

### Replaced or removed legacy application files

- Removed `CUSTOMER-README.md`, `api/_background.js`, `api/_billing.js`, `api/_db.js`, `api/_http.js`, `api/_license-view.js`, `api/_password.js`, `api/_tenant.js`, `api/auth.js`, and `api/data.js`.
- Removed `customer-preload.js`, `launch.js`, `license-public.pem`, `main.js`, `preload.js`, `product-security.js`, `product.config.json`, `template.manifest.json`, `update-public.pem`, and `updater.js`.
- Removed `renderer/customer-display.html`, `renderer/index.html`, `renderer/style.css`, all legacy `renderer/js/*` files, `renderer/lib/html2pdf.bundle.min.js`, `scripts/build-customer.js`, and `scripts/db-init.js`.
- Retained and replaced the customer-facing package/deployment surface in `package.json`, `package-lock.json`, and `vercel.json`.

### Changed tracked files

- `.env.example`, `.gitattributes`, `.gitignore`, `AGENTS.md`, `migrations/README.md`, `package.json`, `package-lock.json`, and `vercel.json`.
- All Markdown files under `docs/` describe the replacement architecture, operational guidance, or status; new implementation files are organized under `app/`, `lib/`, `modules/`, `migrations/`, `public/`, and `tests/`.

### Added implementation files

- `app/`: application layout/styles, public shell, PWA registration/manifest/offline page, setup/login, dashboard, product/customer/supplier forms and tables, POS, purchases, inventory/adjustments/transfers, payments, sales/invoice/statement screens, staff/device access UI, and API routes for authentication, staff/device administration, catalog entities, payments, purchases, sales, inventory adjustments/transfers, and sync.
- `lib/`: database client, authentication/session/permission/security code, decimal utilities, offline encryption/database/outbox/sync client, and input validation schemas.
- `modules/`: shop sales, purchasing receipts, accounting journals/ledger/payments/statements, inventory adjustment/movement/costing/transfer logic, and sync push processing.
- `migrations/0001-initial-business.ts` through `migrations/0007-inventory-adjustments.ts`.
- `public/icon.svg`, `public/sw.js`; `tests/unit/*.test.ts`; `docs/REQUIREMENTS.md` and the replacement documentation set.
- Next.js/TypeScript/Vitest configuration: `eslint.config.mjs`, `next-env.d.ts`, `next.config.ts`, `postcss.config.mjs`, `tsconfig.json`, and `vitest.config.ts`.

The exact per-path workspace inventory, including every tracked modification/removal and every added file, is maintained in [FILE-INVENTORY.md](FILE-INVENTORY.md). Ignored local configuration is intentionally excluded and must remain private.
