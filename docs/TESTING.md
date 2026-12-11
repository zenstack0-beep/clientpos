# Testing

Run the project checks with:

```sh
npm test
npm run typecheck
npm run lint
npm run build -- --webpack
```

## Latest local results

- `npm run typecheck` — passed.
- `npm run lint` — passed with `--max-warnings=0`.
- `npm test -- --run` — passed: 39 files, 149 tests. Product CSV tests cover quoting/escaping, formula-injection protection, UTF-8 BOM and accounting-only cost/wholesale columns, streamed CSV parity, cursor cleanup on cancellation and request abort, and cursor read-error handling. Product-export route tests cover authentication, permission denial, active-product filtering, accounting-only projection, supplier omission, and response headers. Environment-owner tests cover credential validation, exact matching, one-time owner creation, stored-hash login for existing accounts, protection from environment-based password resets, and refusal to initialize databases containing prior records. Product import tests cover templates, multiline/blank-line physical row numbering, validation, in-file duplicates, row-level audit details, server collision rejection without partial writes, offline projection acknowledgement, and size-aware push batching. Code 128 tests cover the set B start/stop symbols, checksum, complete symbol-pattern table, exact value/case preservation, and ASCII/length validation. Category-management tests cover revisioned add/activate/deactivate, append-only idempotent audit events, legacy revision initialization, invalid names, duplicate names, and stale revisions. Product-maintenance tests cover inactive-category rules, brand/supplier assignment and clearing, inactive/unknown supplier rejection, price history, offline sync-envelope validation, idempotent retries, stale revisions, below-cost rejection, and protection of purchase cost/unit/stock tracking. Product-duplication tests cover schema validation and ensure brand and an optional supplier are retained without copying source IDs or stock balances. Sync projection tests verify supplier IDs/names are hidden from roles without supplier access and category status/revision are synced. POS lookup tests cover name/SKU/barcode search, category filtering, exact scanner resolution, and ambiguous barcodes. Service-material tests cover weighted-average cost posting, one-journal behavior, response-loss idempotency when replayed offline, available stock after reservations/allocations, role/terminal-job rejection, conflicting issue IDs, and input constraints. Sync projection tests verify service material cost is only in accounting-reader projections and is excluded for technicians. Service-calendar tests cover leap-month grids, Colombo date boundaries, month navigation, date selection, and invalid query fallback. Service-contract tests cover date validation in `Asia/Colombo`, location/contract idempotency and history, optimistic revisions, current-agreement uniqueness, and lifecycle actions. Service-job tests verify saved-site/customer validation and authoritative server snapshots. Existing coverage includes cash, farm, returns, sync, inventory, costing, statements, and offline storage.
- `npm run build -- --webpack` — passed. The production build includes `/api/auth/login`, `/api/auth/setup`, transactional environment-configured first-owner initialization, `/api/products/[productId]`, `/api/catalog/categories`, `/api/products/import/preview`, `/api/products/imports`, Code 128 product label printing, visible and full-cloud streaming product CSV export, product import, the product-maintenance, category-management and duplication UI with brand and primary-supplier fields, POS barcode/category interface and `/api/service/jobs/[jobId]/materials`, plus all current dashboard, API, synchronization, and PWA routes.
- `npm run typecheck` — passed after the production build generated stable Next.js route types.
- `npm run lint` — passed with zero warnings.

Unit coverage includes product CSV parser, validation, audit and offline batch-sizing behavior; authentication, staff-role validation, password hashing, permissions, product edit schema/domain behavior and price history, duplicate-product schema behavior, cash-session browser checks, owner reassignment, decimal-safe close summaries, farm tank schema validation and idempotent service behavior, tank count changes for production/mortality, deactivation protection, service-job schema/domain behavior, saved-site/customer matching and authoritative snapshotting, technician sync privacy, service-location and contract schema/domain behavior, calendar/timezone validation, catalog and inventory validation, Decimal128/journal balancing, weighted-average costing, account statements, encrypted IndexedDB outbox lifecycle, and sale, purchase, and payment validation.

## Missing acceptance coverage

- MongoDB integration tests for transaction behavior (including atomic product import), migration idempotency/indexes (including migration 0024), and concurrent invoice/receipt allocation.
- End-to-end reconciliation tests for sales, purchases, customer/supplier payments, inventory movements, balances, and journal entries.
- Browser e2e, including login/setup, full cashier and receiving flows, print layouts, authorization, and error recovery.
- Offline network loss, browser restart, local login, sync pull, duplicate replay across devices, conflict review, multi-tab, and device authorization.
- Farm workflows beyond tank registry and batch/mortality, complete service one-time and recurring contract billing, recurring visit calendar, non-material expense/photo lifecycle, service material API/MongoDB transaction acceptance, migration idempotency/index verification, purchase return and sales return DB reconciliation, stock transfer/count/adjustment DB coverage, cash-session transaction/concurrency/close approval, and financial statement/report reconciliation.
- Chrome, Edge, Safari, and mobile-device acceptance; accessibility and load/performance checks.
- Production backup/restore rehearsal and production-domain acceptance.

These local checks establish that the current source type-checks, lints, passes its unit suite, and builds. Migration 0024 remains unapplied; no MongoDB transaction, deployed API, live browser, or offline-network acceptance was run. These checks do not establish production-data safety or full plan acceptance.


## Stakeholder overview dashboard

Added `tests/unit/dashboard-date-range.test.ts` for Asia/Colombo inclusive date boundaries, previous-period calculation, and invalid/oversized ranges. On 2026-12-11, `npm test` passed all 40 files and 152 tests, `npm run typecheck` passed, `npm run lint` passed, `npm run build` completed successfully, and `git diff --check` was clean. Dashboard drill-down behavior is covered by server-rendered query filters. Service-worker cache version 4 is build-checked, but installation/activation, browser interaction, offline reconnection, and device-width acceptance were not exercised in a browser.
