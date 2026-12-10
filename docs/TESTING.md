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
- `npm test` — passed: 21 files, 70 tests. Coverage includes cash drawer math, daily report boundaries/totals, owner browser recovery, tank creation/status/count behavior, farm batch/mortality validation, offline tank projection protection, returns, sync, inventory, costing, and statements.
- `npm run build -- --webpack` — passed. The build includes `/api/farm/tanks`, `/api/farm/tanks/[tankId]`, `/api/farm/batches`, `/dashboard/farm`, `/api/cash-sessions`, `/api/purchases`, `/api/sales/[saleId]/returns`, `/dashboard/cash-registers`, `/dashboard/purchases`, and `/dashboard/sales/[saleId]` alongside the existing PWA routes.

Unit coverage includes authentication, staff-role validation, password hashing, permissions, cash-session browser checks, owner reassignment, decimal-safe close summaries, farm tank schema validation and idempotent service behavior, tank count changes for production/mortality, deactivation protection, catalog and inventory validation, Decimal128/journal balancing, weighted-average costing, account statements, encrypted IndexedDB outbox lifecycle, and sale, purchase, and payment validation.

## Missing acceptance coverage

- MongoDB integration tests for transaction behavior, migration idempotency, indexes, and concurrent invoice/receipt allocation.
- End-to-end reconciliation tests for sales, purchases, customer/supplier payments, inventory movements, balances, and journal entries.
- Browser e2e, including login/setup, full cashier and receiving flows, print layouts, authorization, and error recovery.
- Offline network loss, browser restart, local login, sync pull, duplicate replay across devices, conflict review, multi-tab, and device authorization.
- Farm and service workflows beyond tank registry and batch/mortality, tank/batch MongoDB transaction acceptance, migration idempotency/index verification, purchase return and sales return DB reconciliation, stock transfer/count/adjustment DB coverage, cash-session transaction/concurrency/close approval, and financial statement/report reconciliation.
- Chrome, Edge, Safari, and mobile-device acceptance; accessibility and load/performance checks.
- Production backup/restore rehearsal and production-domain acceptance.

These local checks establish that the current source type-checks, lints, passes its unit suite, and builds. They do not establish production-data safety or full plan acceptance.
