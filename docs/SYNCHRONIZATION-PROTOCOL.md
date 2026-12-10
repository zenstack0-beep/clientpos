# Synchronization protocol

## Current request flow

The browser stores encrypted local projections and outbox commands in IndexedDB. Version 2 adds a user-keyed entity store and a `createdByUserId` outbox index while retaining the old store. A one-time browser migration associates old local projections only when an encrypted pending command identifies both their collection and record ID. Unattributed legacy projections remain in the old encrypted store and are not read by the application.

The active push envelope includes the operation ID, authenticated creator, schema version, command kind, division, payload, and a browser-generated device ID. The browser registers this user-bound ID after sign-in; bootstrap, push, pull, status, and conflict reads require its active server record. Owners can inspect and revoke or restore registered devices under Staff access. `/api/sync/push` accepts up to 50 operations. The server revalidates the actor, role, payload, business dependencies, and current inventory/ledger constraints. A supported command, its business records, stock or journal effects, and idempotency receipt commit in one MongoDB transaction. Reusing the same operation ID and payload returns the original result. Unresolved local records remain encrypted until the server acknowledges them.

## Endpoints

- `POST /api/sync/bootstrap` scans the initial authorized dataset in pages of 50 and returns a signed continuation cursor. The final page returns a pull cursor anchored to the MongoDB operation-time watermark captured before scanning.
- `POST /api/sync/pull` resumes a MongoDB change stream from that watermark or its opaque resume token, returns up to 50 authorized entity updates, and advances the signed cursor.
- `POST /api/sync/push` accepts the idempotent operation batch described above.
- `POST /api/sync/devices/register` creates or refreshes the authenticated user's browser record; a revoked record cannot self-reactivate.
- `POST /api/sync/status` reports the signed-in user's acknowledged operation count, unresolved server outcomes, latest acknowledgement time, and readable collection names for an active device.
- `POST /api/sync/conflicts` returns only that signed-in user's saved rejection/conflict summaries for an active device. The operation payload is not copied into the conflict collection.
- `GET /api/admin/devices` and `PATCH /api/admin/devices/{deviceId}` let an owner review devices and revoke or restore sync access. Restoring access requires the staff account to be active.

Bootstrap and pull cursors are HMAC-signed with `AUTH_SECRET` and bound to user ID, current role, browser device ID, purpose, and a seven-day expiry. A role or device mismatch, expired cursor, or change-stream history loss requires a new bootstrap. The cursor contains BSON Extended JSON so MongoDB timestamps and resume tokens survive JSON transport.

Readable collections are selected from built-in role permissions. Cashier sales are filtered to the authenticated creator. Inventory records are limited to the role's current division scope and visible locations. Products omit cost and wholesale fields unless the user has `accounting.read`. Every collection is projected through an explicit allowlist; authentication, session, password, and sync receipt collections are never sent to the browser. Financial and inventory side effects are not guessed from command payloads: the feed sends the server's current projected records.

Service technicians receive only `service_jobs` assigned to their user ID. Their customer projections omit email, address and credit-limit fields, and their service-job event history is not synced. An assignment-change event includes the previous technician ID solely to send that user a `service_jobs` deletion tombstone; general physical deletes still have no tombstone support.

Device records are a revocable allowlist keyed by a random UUID in browser local storage. They are bound to the signed-in user and checked on every sync endpoint, but they are not cryptographic device credentials or hardware attestation; an authenticated user can enroll another browser. Revocation blocks later cloud access but cannot erase an offline cache.

The browser applies each entity page and its cursor in one IndexedDB transaction. It skips records targeted by unresolved local outbox commands, preventing cloud data from replacing a pending projection. It syncs on dashboard start, connectivity recovery, tab visibility, local queue events, and a 30-second foreground retry. A `/api/sync/status` request is used as the cloud/API health check; `navigator.onLine` alone does not decide whether sync is available. Browsers with the Web Locks API serialize sync per user across tabs.

## Supported push commands

`customer.create`, `product.upsert` (insert-only), `sale.create`, `sale.return` (cash refunds are rejected from offline-origin operations), `purchase.create`, `purchase.return`, `customer.payment`, `supplier.payment`, one-product same-division `inventory.transfer`, `inventory.adjust`, `farm.tank.create`, `farm.production`, `farm.mortality`, and `service.job` (create/update). Farm records require `farm.manage`, validate the `fish-farm` division, and do not post financial values. Tank creation is idempotent and creates an audit event; queued production must follow queued tank creation, and production/mortality update the tank count and batch event transactionally. Tank status changes are online-only. Service job commands require `service.manage`, validate `aquarium-service`, and write a bounded checklist/work order plus immutable event in one transaction. Creates can optionally reference a saved service location; sync rechecks the active customer/site relationship and copies the current site name/address into the job snapshot. Updates require the expected revision and an idempotent event ID; completed jobs require all checklist items. They do not post service charges, inventory, expenses or invoices. Sale returns recheck original quantities, tenders, stock, and balances; online cash refunds additionally require the acting cashier's open same-division session and reduce expected drawer cash atomically. A cash-paid purchase carries its session ID in the encrypted outbox and conflicts if that same-cashier/same-division session is no longer open. Supplier returns recheck quantities, tenders, available stock, payable/advance balances, and carrying value; cash supplier refunds are online-only and credit the linked open session atomically. Enums without a domain handler remain rejected and visible for review.

Saved service locations and contracts are deliberately absent from accepted push types. Location/contract mutations are owner/manager online-only administration and are validated against current customer, employee, revision, and lifecycle state. Their event history is appended in the same database transaction as each mutation. Contract fee/billing-day terms do not trigger scheduled jobs or invoices.

## Current limits and acceptance still required

- Bootstrap is a bounded scan of live collections, not a database snapshot held across HTTP pages. Its watermark is acquired before the scan, and the later change stream replays intervening inserts/updates/replacements. Replayed records are safe to apply repeatedly. This does not provide a strict multi-collection snapshot guarantee.
- The feed currently includes inserts, updates, and replacements. Business UI uses soft deactivation; physical-delete tombstones and removed-record reconciliation are not implemented.
- Technician assignment revocation emits a targeted job tombstone and deletes the former technician's encrypted local projection unless it is protected by a pending local command. This special case is distinct from the unsupported general hard-delete behavior above.
- The change stream was not tested against the customer's Atlas deployment in this work. MongoDB change streams require a replica-set or sharded deployment and retained history. A lost history returns a bootstrap-required response.
- The local cache is user-scoped and browser sync IDs can be revoked, but there is no cryptographic device authorization, offline login, or offline dashboard authorization. Revocation cannot erase data from a disconnected device.
- No stock allocation is reserved for offline devices. Pending offline sales, adjustments, transfers, and receipts do not change authoritative cloud balances until accepted.
- Conflict outcomes are stored server-side, but manager conflict-resolution UI, payload correction/replay workflows, dependency ordering, attachment sync, and durable recovery import/export are not implemented.
- Web Locks serialize tabs in supporting browsers. A fallback browser without Web Locks has only per-page promise deduplication; robust cross-tab coordination is still incomplete.
- Periodic retries run while the authenticated dashboard is open. Closed-app background sync is not implemented.

No Atlas writes, migrations, Vercel setting changes, deployments, or production verification were performed as part of this implementation slice.

For existing databases, migration 0011 adds the conflict lookup index, migration 0012 adds the device lookup index, migration 0018 adds service job/history indexes, migration 0019 adds service location/contract/history indexes, and migration 0020 adds the linked-job location/schedule index. Run the corresponding scripts with `--backup-verified` only after verifying a restorable backup. No migration was run against a database during this implementation.
