# Implementation delivery inventory

Files delivered in commits `bbbb9db`, `1a6b2cb`, and `7c0ca84` on `codex/retailpro-cost-integrity`. This records implementation artifacts across those commits; unrelated local workspace changes are excluded. Ignored local configuration, including `.env.local`, is excluded and must remain private.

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

## Shared application, sync, accounting, and documentation updates

- `app/api/auth/setup/route.ts`
- `app/api/sales/route.ts`
- `app/dashboard/sales/[saleId]/page.tsx`
- `app/dashboard/sales/page.tsx`
- `docs/ACCOUNTING-RULES.md`
- `docs/ADMIN-GUIDE.md`
- `docs/API-DOCUMENTATION.md`
- `docs/FILE-INVENTORY.md`
- `docs/IMPLEMENTATION-STATUS.md`
- `docs/INVENTORY-COSTING.md`
- `docs/OFFLINE-ARCHITECTURE.md`
- `docs/REQUIREMENTS-TRACEABILITY.md`
- `docs/REQUIREMENTS.md`
- `docs/SECURITY.md`
- `docs/SYNCHRONIZATION-PROTOCOL.md`
- `docs/SYSTEM-ARCHITECTURE.md`
- `docs/TESTING.md`
- `docs/USER-GUIDE.md`
- `lib/offline/outbox.ts`
- `lib/offline/sync-client.ts`
- `migrations/README.md`
- `modules/accounting/statement-reader.ts`
- `modules/inventory/movements.ts`
- `modules/shop/sales.ts`
- `modules/synchronization/push.ts`
- `scripts/create-super-admin.mjs`
