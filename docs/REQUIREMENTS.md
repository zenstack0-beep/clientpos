# Replacement requirements baseline

This is a traceable short form of the supplied Blue Water replacement plan. The complete attachment's capability groups and their current evidence are mapped in [REQUIREMENTS-TRACEABILITY.md](REQUIREMENTS-TRACEABILITY.md).

1. Replace the old application in the same repo and existing Vercel project with an independent Blue Water web system.
2. Support Aquarium Shop, Fish Farm, and Aquarium Service, with shared products, customers, suppliers, inventory, accounting, and reporting.
3. Use Next.js, TypeScript, MongoDB Atlas, schema validation, Decimal128, PWA, IndexedDB, and a modular monolith.
4. Implement the complete shop POS, product catalogue, locations, stock adjustments, transfers, internal consumption, purchases, suppliers, and weighted-average costing.
5. Implement farm production, fish inventory, mortality, costing, and farm sales.
6. Implement service customers/contracts, scheduled jobs, field operations, materials, invoices, and recurring billing.
7. Maintain customer and supplier ledgers, advances, payments, statements, and aging.
8. Post balanced, auditable accounting entries and provide division and consolidated financial reports without assuming tax registration.
9. Provide offline operation across authorized modules, device-scoped permissions, durable local transactions, push/pull sync, stock allocations, and conflict resolution.
10. Secure auth/RBAC, settings, audit trails, object storage, monitoring, backup/recovery, and scheduled tasks.
11. Keep a requirements matrix, automated business/security/offline tests, user/admin guides, and deployment/rollback documentation.
12. Back up source and legacy business data, isolate dev/preview/production databases, deploy a verified preview, then replace the exact approved production target.

Completion requires every requirement to be implemented, tested, reconciled, and verified on the approved production URL. Current progress and release blockers are listed in [IMPLEMENTATION-STATUS.md](IMPLEMENTATION-STATUS.md).

The detailed plan has 21 ordered delivery phases and includes major unfinished areas such as farm and service management, complete finance, full offline synchronization, and device authorization. Device enrollment and owner revocation are implemented as a partial sync control; cryptographic identity, offline authorization, and multi-device allocation remain outstanding. This requirements summary does not imply the overall plan is complete.
