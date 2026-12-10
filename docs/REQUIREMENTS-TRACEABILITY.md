# Requirements traceability

This matrix tracks the supplied replacement plan at a functional level. **Implemented** means code exists; it does not imply business acceptance. **Partial** means some foundations or workflows exist but the complete requirement is not met. **Not implemented** items remain part of the requested scope.

| Plan area | Requirement | Status | Code / evidence | Remaining acceptance work |
|---|---|---|---|---|
| 1–5 | Replace legacy application with Blue Water web/PWA architecture | Partial | `app/`, `modules/`, `lib/`, `vercel.json` | Full feature parity, deploy preview, cross-browser acceptance |
| 6 | Divisions and business navigation | Partial | `migrations/0001-initial-business.ts`, `app/dashboard/layout.tsx` | Division admin/configuration and complete role-specific modules |
| 7–8 | Retail catalog and shop checkout | Partial | `app/dashboard/pos/`, `modules/shop/sales.ts`, `app/api/sales/` | Returns/refunds, barcode flows, taxes, cash sessions, integration tests |
| 9–11 | Locations, stock movement, transfers, adjustments, internal use | Partial | `modules/inventory/transfer.ts`, `modules/inventory/adjustment.ts`, `modules/inventory/movements.ts`, `app/dashboard/inventory/transfers/`, `app/dashboard/inventory/adjustments/`, `app/api/inventory/transfers/`, `app/api/inventory/adjustments/` | Multi-line/cross-division transfers, multi-product count sessions, reservations, internal use, returns |
| 12–13 | Suppliers and purchasing | Partial | `app/dashboard/purchases/`, `modules/purchasing/receive.ts`, `app/api/purchases/` | Purchase orders, supplier returns, attachments, reconciliation tests |
| 14 | Fish-farm operations | Not implemented | None | Batch lifecycle, feeding, mortality, growth, treatment, farm stock and reports |
| 15 | Aquarium service operations | Not implemented | None | Contracts, recurring plans, scheduling, visits, checklists, materials, invoicing |
| 16–17 | Customer management and customer sheets | Partial | `app/dashboard/customers/`, `modules/accounting/payments.ts`, `modules/accounting/statement-reader.ts` | Customer sheets, aging, payment history exports, credit controls UI |
| 18–20 | Accounting, expense/income, reporting | Partial | `modules/accounting/journal.ts`, `ledger.ts`, `payments.ts` | Expense entry, bank reconciliation, close, financial statements, tax and reports |
| 21–26 | Offline PWA, durable data, synchronization and conflict handling | Partial | `lib/offline/`, `modules/synchronization/push.ts`, `app/api/sync/push/` | Offline restart/login, pull, allocation, conflict UI, device auth, multi-tab, attachments, background sync |
| 27–29 | Database, APIs, authentication and authorization | Partial | `lib/database/`, `app/api/`, `lib/auth/`, `lib/security/`, `app/dashboard/users/`, `migrations/0004-operational-indexes.ts`, `migrations/0005-user-administration-lock.ts`, `migrations/0007-inventory-adjustments.ts` | Environment isolation, custom permission editor, device controls, integration/security acceptance, operational backup/restore |
| 30–32 | Owner dashboard, business metrics, reports | Partial | `app/dashboard/page.tsx` | Complete dashboard metrics, filters, exports, reports and reconciliations |
| 33–34 | Documents, notifications, schedules and automation | Not implemented | None | Object storage, notification service, recurring jobs and cron routes |
| 35–37 | Security, backup, recovery and performance | Partial | `docs/SECURITY.md`, `docs/BACKUP-RECOVERY.md`, `docs/ROLLBACK-PLAN.md` | Automated backups, restore drills, monitoring, load/performance and threat acceptance |
| 38 | Initial business setup | Partial | `app/setup/`, `migrations/0001-initial-business.ts` | Complete guided configuration, seed data review and migration integration tests |
| 39 | Automated tests | Partial | `tests/unit/`, `docs/TESTING.md` | Mongo/API integration, e2e, offline reload, concurrency, device/role and domain acceptance |
| 40–43 | Deployment, cutover, rollback | Not accepted | `docs/DEPLOYMENT.md`, `docs/ROLLBACK-PLAN.md` | Preview validation, environment setup, data backup/restore proof, explicit production release |
| 44–45 | Acceptance and final evidence | Not complete | This matrix and `docs/TESTING.md` | Requirement-by-requirement sign-off and production verification |

## Verified local checks

- `npm run typecheck`: passed.
- `npm run lint`: passed.
- `npm test`: passed, 11 test files and 32 tests.
- `npm run build -- --webpack`: passed; output included `/api/inventory/adjustments` and `/dashboard/inventory/adjustments`. See [TESTING.md](TESTING.md) for test limitations.

No Atlas writes, Vercel configuration changes, or deployments have been made. A source backup does not satisfy the production data backup requirement. See [IMPLEMENTATION-STATUS.md](IMPLEMENTATION-STATUS.md) for current cutover constraints.
