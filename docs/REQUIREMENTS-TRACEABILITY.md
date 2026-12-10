# Requirements traceability

This matrix tracks the supplied replacement plan at a functional level. **Implemented** means code exists; it does not imply business acceptance. **Partial** means some foundations or workflows exist but the complete requirement is not met. **Not implemented** items remain part of the requested scope.

| Plan area | Requirement | Status | Code / evidence | Remaining acceptance work |
|---|---|---|---|---|
| 1–5 | Replace legacy application with Blue Water web/PWA architecture | Partial | `app/`, `modules/`, `lib/`, `vercel.json` | Full feature parity, deploy preview, cross-browser acceptance |
| 6 | Divisions and business navigation | Partial | `migrations/0001-initial-business.ts`, `app/dashboard/layout.tsx` | Division admin/configuration and complete role-specific modules |
| 7–8 | Retail catalog and shop checkout | Partial | `app/dashboard/pos/`, `modules/shop/sales.ts`, `app/api/sales/`, `app/api/sales/[saleId]/returns/`, `modules/shop/returns.ts`, `app/dashboard/cash-registers/`, `modules/accounting/cash-sessions.ts`, `modules/accounting/payments.ts`, migrations `0014`/`0015`, cash/payment unit tests | Online cash POS sales, customer receipts, supplier payments, cash refunds, drawer movements, and close-count review post to sessions and accounting as a partial slice. Cash refunds are online-only. The current-browser close guard is not cross-device; daily cash reports, exchange workflow, Mongo/browser/device tests, barcode coverage, and tax policy remain |
| 9–11 | Locations, stock movement, transfers, adjustments, internal use | Partial | `modules/inventory/transfer.ts`, `modules/inventory/adjustment.ts`, `modules/inventory/movements.ts`, location-scoped recent ledger in `app/dashboard/inventory/page.tsx`, migrations `0006`, `0007`, `0013` | Multi-line/cross-division transfer lifecycle, multi-product count sessions, reservations/allocations, internal use, disposal and reconciliation |
| 12–13 | Suppliers and purchasing | Partial | `app/dashboard/purchases/`, `app/dashboard/purchases/[purchaseId]/`, `modules/purchasing/receive.ts`, `modules/purchasing/returns.ts`, `app/api/purchases/`, `app/api/purchases/[purchaseId]/returns/`, migration `0010` | Purchase returns now support quantity/tender caps, stock carrying-value reduction, cash/bank refunds or payable/advance supplier credit, journals, statement history, and offline push. Remaining: purchase orders, attachments, Mongo/API/browser reconciliation tests |
| 14 | Centralized weighted average costing | Partial | `modules/costing/weighted-average.ts`, purchase receipt and return costing | Cross-division costing, valuation reconciliation, integration tests |
| 15 | Fish-farm operations | Partial | `app/dashboard/farm/`, `app/api/farm/batches/`, `modules/farm/batches.ts`, `migrations/0008-farm-records.ts`, `lib/validation/farm.ts` | Only production batch registration and mortality are covered; tank management, feeding, growth, treatment, cost allocation, harvest, sales, reports, API/offline integration tests and policy approval remain |
| 16 | Aquarium service operations | Not implemented | None | Contracts, recurring plans, scheduling, visits, checklists, materials, invoicing |
| 17–18 | Customer management and customer sheets | Partial | `app/dashboard/customers/`, `modules/accounting/payments.ts`, `modules/accounting/statement-reader.ts` | Customer sheets, aging, payment history exports, credit controls UI |
| 19–21 | Accounting, expense/income, reporting | Partial | `modules/accounting/journal.ts`, `ledger.ts`, `payments.ts`, cash drawer posting in `modules/accounting/cash-sessions.ts` | General expense and income workflows, cash/bank reconciliation, close, financial statements, tax and reports |
| 21–26 | Offline PWA, durable data, synchronization and conflict handling | Partial | User-partitioned IndexedDB cache, encrypted outbox, `/api/sync/bootstrap`, `/api/sync/pull`, `/api/sync/push`, `/api/sync/status`, `/api/sync/conflicts`, `/api/sync/devices/register`, owner-managed device controls, signed cursors and foreground pull client | Strict snapshot guarantee, hard-delete tombstones, offline authorization, stock allocations, conflict-resolution UI, dependency graph, resilient cross-tab fallback, attachments, recovery export/import, closed-app background sync, Atlas change-stream acceptance |
| 27–29 | Database, APIs, authentication and authorization | Partial | `lib/database/`, `app/api/`, `lib/auth/`, `lib/security/`, `app/dashboard/users/`, `migrations/0004-operational-indexes.ts`, `migrations/0005-user-administration-lock.ts`, `migrations/0007-inventory-adjustments.ts`, `migrations/0012-sync-devices.ts` | Environment isolation, custom permission editor, cryptographic device credential, integration/security acceptance, operational backup/restore |
| 30–32 | Owner dashboard, business metrics, reports | Partial | `app/dashboard/page.tsx` | Complete dashboard metrics, filters, exports, reports and reconciliations |
| 33–34 | Documents, notifications, schedules and automation | Not implemented | None | Object storage, notification service, recurring jobs and cron routes |
| 35–37 | Security, backup, recovery and performance | Partial | `docs/SECURITY.md`, `docs/BACKUP-RECOVERY.md`, `docs/ROLLBACK-PLAN.md` | Automated backups, restore drills, monitoring, load/performance and threat acceptance |
| 38 | Initial business setup | Partial | `app/setup/`, `migrations/0001-initial-business.ts` | Complete guided configuration, seed data review and migration integration tests |
| 39 | Automated tests | Partial | `tests/unit/`, `docs/TESTING.md` | Mongo/API integration, e2e, offline reload, concurrency, device/role and domain acceptance |
| 40–43 | Deployment, cutover, rollback | Not accepted | `docs/DEPLOYMENT.md`, `docs/ROLLBACK-PLAN.md` | Preview validation, environment setup, data backup/restore proof, explicit production release |
| 44–45 | Acceptance and final evidence | Not complete | This matrix and `docs/TESTING.md` | Requirement-by-requirement sign-off and production verification |

## Full-plan audit detail

The attachment's detailed requirements are grouped below. Status means implementation evidence exists in this repository; it does not imply production acceptance. Specific subfeatures remain open even in rows marked Partial.

| Plan sections | Capability group | Current status | Evidence | Remaining work |
|---|---|---|---|---|
| 1–5, 41–42 | Existing Next.js/Vercel application, modular architecture, environment configuration | Partial | `app/`, `modules/`, `lib/`, `vercel.json`, `.env.example` | Complete environment validation, region/config review, preview isolation, storage/monitoring providers; verify actual Vercel deployment without exposing env values |
| 6, 30–32 | Divisions, permissions, owner dashboard, reports | Partial | initial division seed, dashboard, built-in roles | Division settings and per-division workflows, complete owner metrics, report filters/exports and reconciliations |
| 7–8, 18–20 | Shop POS and cash register | Partial | POS and sales return routes/services; cash-session route/UI/domain, payment routes/domain, migrations `0014`/`0015`, and unit tests | Online cash sales, customer receipts, supplier payments, cash refunds, and drawer movements post to sessions and accounting. Cross-device pending-operation checks, offline cash refunds, daily reconciliation/reporting, exchange, hold/quote, and integration tests remain |
| 9–13 | Catalog, inventory, transfers, consumption, purchasing | Partial | product/purchase APIs, recent location-scoped movement history, adjustments, purchase returns, same-division single-item transfer, weighted average | product imports/labels, cross-division multi-line transfer lifecycle, counts/reservations/internal consumption, reconciliation, purchase orders and attachments |
| 14 | Centralized weighted average costing | Partial | `modules/costing/weighted-average.ts`, purchase receipt and return costing | Cross-division costing, full stock valuation reconciliation, integration tests |
| 15 | Fish farm | Partial | Batch/mortality module, UI, API, and migration 0008 | feeding, growth, treatment, harvest, transfers, sales, cost and reports |
| 16 | Aquarium service | Not implemented | No service module or route | contracts, recurring schedules, visits, checklists, materials, invoices, payment and profitability |
| 17–18 | Customer accounts and customer sheets | Partial | customer API, statements and payments | aging, credit controls UI, export/print sheets, comprehensive reconciliation |
| 21–26 | Offline/PWA and synchronization | Partial | public service worker shell, encrypted user-partitioned IndexedDB cache, paginated bootstrap and resumable change-stream pull, push endpoint, user-specific status/conflict summaries, user-bound registered devices with owner revocation | offline-authenticated app shell, cryptographic device identity, snapshot/tombstone guarantees, inventory allocation, conflict UX, durable attachment support, recovery export/import, background/closed-app sync, live Atlas acceptance |
| 27–29, 35–38 | Database, auth/RBAC, security, backup/recovery, settings | Partial | MongoDB client, setup migrations, scrypt/session, built-in roles, owner-managed sync-device records | audited custom permissions/settings, migration integration tests, audit UI, automated backups/restore drill, monitoring, hardware-bound device credentials |
| 33–34 | Documents, notifications, recurring jobs | Not implemented | No configured storage/notification/scheduler integration | customer-owned providers, access controls, cron authorization, retry/idempotency, delivery history |
| 39, 43–45 | Tests, acceptance, deployment and rollback | Not accepted | unit test suite and local build | DB/API/e2e/offline/concurrency tests, all 13 acceptance scenarios, verified preview, backup restore, production approval and URL verification |
| 46–50 | Delivery process and documentation | Partial | documentation set and local scripts | remaining guides/matrices, measured benchmarks, actual implementation/test evidence, known limitation and client confirmation record |

No section above is marked complete solely because a route or page exists. The synchronization client is connected to bootstrap and change-stream endpoints, and sync devices can be enrolled and revoked; the bootstrap scan is not a strict snapshot, and hard-delete tombstones, multi-device stock allocation, and manager conflict resolution remain open. The current local checks cover unit-level behavior only and do not establish DB, multi-device, offline browser, backup, or production correctness.

### Farm vertical slice evidence

Batch registration and mortality are connected to a permission-checked UI, Zod validation, transaction-backed MongoDB writes, idempotent sync push, encrypted local outbox persistence, and unique/history indexes. Batch counts are whole fish. This slice deliberately does not assign a monetary value or journal entry: production costing and mortality accounting remain marked `pending-accounting-policy` until the required accounting policy is confirmed. Fish farm functionality is therefore partial, not complete.

## Verified local checks

- `npm run typecheck`: passed.
- `npm run lint`: passed.
- `npm test`: passed, 18 test files and 56 tests, including cash drawer expected-balance and balanced journal mappings, farm, sale return, purchase return, sync cursor, offline cache, device authorization, and inventory history permissions.
- `npm run build -- --webpack`: passed; output includes the cash-session API/page, owner device endpoints, and all synchronization routes. See [TESTING.md](TESTING.md) for remaining integration limitations.

No Atlas writes, Vercel configuration changes, or deployments have been made. A source backup does not satisfy the production data backup requirement. See [IMPLEMENTATION-STATUS.md](IMPLEMENTATION-STATUS.md) for current cutover constraints.
