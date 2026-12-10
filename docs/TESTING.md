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
- `npm test` — passed: 20 files, 65 tests, including cash drawer math and journal mapping, Asia/Colombo business-day boundaries, decimal-safe daily cash totals, browser binding, owner recovery idempotency/target-cashier checks, purchase cash-session validation, pre-close detection of unresolved cash purchases and other cash operations in the current browser, farm, sale/purchase return validation, sync cursor/device authorization, inventory history permissions, cost allocation, and inventory valuation rounding.
- `npm run build -- --webpack` — passed; generated `/api/cash-sessions`, `/api/purchases`, `/api/sales/[saleId]/returns`, `/dashboard/cash-registers` with owner browser recovery and daily close report, `/dashboard/purchases`, and `/dashboard/sales/[saleId]` along with the existing PWA routes.

Unit coverage currently includes authentication, email-form usernames, built-in staff role validation, password hashing, permissions including owner-only recovery rights, cash-session same/mismatched browser ID comparison, owner reassignment idempotency and same-cashier/active-device enforcement, business-date boundaries and decimal-safe close summaries, fish farm batch/mortality payload validation, catalog and inventory-adjustment/transfer validation, Decimal128/journal balancing, weighted-average inventory receipt/issue/transfer/adjustment primitives, exact-decimal account statement ordering/balances, encrypted IndexedDB outbox commits/retries/acknowledgements/conflict retention, and sale, purchase, and payment payload validation.

## Missing acceptance coverage

- MongoDB integration tests for transaction behavior, migration idempotency, indexes, and concurrent invoice/receipt allocation.
- End-to-end reconciliation tests for sales, purchases, customer/supplier payments, inventory movements, balances, and journal entries.
- Browser e2e, including login/setup, full cashier and receiving flows, print layouts, authorization, and error recovery.
- Offline network loss, browser restart, local login, sync pull, duplicate replay across devices, conflict review, multi-tab, and device authorization.
- Farm and service workflows beyond batch/mortality, purchase return and sales return DB transaction/reconciliation and refund integration, stock transfer/count/adjustment DB coverage, cash-session transaction/concurrency/close approval, and financial statement/report reconciliation.
- Chrome, Edge, Safari, and mobile-device acceptance; accessibility and load/performance checks.
- Production backup/restore rehearsal and production-domain acceptance.

These local checks establish that the current source type-checks, lints, passes its unit suite, and builds. They do not establish production-data safety or full plan acceptance.
