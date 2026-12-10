# Synchronization protocol (current)

The browser persists a UUID operation envelope and encrypted local projection atomically. The envelope contains `operationId`, `createdByUserId`, schema version, operation kind, division ID, and payload. `/api/sync/push` accepts batches up to 50.

The server validates the session, actor identity, permission, operation payload, and domain dependencies. A supported command, its business records, stock/journal changes, and `sync_operations` receipt commit in the same MongoDB transaction. Retrying the same operation ID and payload returns the stored result; a reused ID with different content conflicts.

Supported kinds: `customer.create`, `product.upsert` (insert-only), `sale.create`, `sale.return`, `purchase.create`, `purchase.return`, `customer.payment`, `supplier.payment`, `inventory.transfer` for one product within one division, `farm.production` batch registration, and `farm.mortality`. Farm operations require `farm.manage`, validate the `fish-farm` division, and commit the batch/event with an operation receipt in the same transaction. Mortality is rejected as a conflict if it exceeds remaining batch quantity. Farm operations do not post financial values. Sale returns require `sales.refund`; purchase returns require `purchases.manage`. Each return, stock mutation, payable/receivable credit, journal, and operation receipt commit together after the server rechecks original quantities, tender/credit caps, and stock or ledger balances. Other values in the current operation enum are rejected and retained for review.

The client acknowledges only server-confirmed operations. Rejected and conflicted operations stay encrypted in IndexedDB. Network failures return syncing records to pending with a retry message. Push is triggered on app startup, online events, and local queue events.

Not implemented: pull/bootstrap cursors, change feed, tombstones, device/user-scoped sessions, cross-device stock allocations, dependency graph, exponential backoff, multi-tab locking, conflict dashboard, recovery import/export, or background sync after the app is closed. Full offline readiness is not available.
