# Synchronization protocol (current)

The browser persists a UUID operation envelope and encrypted local projection atomically. The envelope contains `operationId`, `createdByUserId`, schema version, operation kind, division ID, and payload. `/api/sync/push` accepts batches up to 50.

The server validates the session, actor identity, permission, operation payload, and domain dependencies. A supported command, its business records, stock/journal changes, and `sync_operations` receipt commit in the same MongoDB transaction. Retrying the same operation ID and payload returns the stored result; a reused ID with different content conflicts.

Supported kinds: `customer.create`, `product.upsert` (insert-only), `sale.create`, `purchase.create`, `customer.payment`, `supplier.payment`, and `inventory.transfer` for a single product within one division. A queued transfer makes no cloud stock change before the server rechecks source availability and accepts it. All other values in the current operation enum are rejected and retained for review.

The client acknowledges only server-confirmed operations. Rejected and conflicted operations stay encrypted in IndexedDB. Network failures return syncing records to pending with a retry message. Push is triggered on app startup, online events, and local queue events.

Not implemented: pull/bootstrap cursors, change feed, tombstones, device/user-scoped sessions, cross-device stock allocations, dependency graph, exponential backoff, multi-tab locking, conflict dashboard, recovery import/export, or background sync after the app is closed. Full offline readiness is not available.
