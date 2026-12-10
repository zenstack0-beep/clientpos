# Offline architecture

The browser stores selected entity projections and queued commands in Dexie/IndexedDB. Each payload and projection is encrypted with AES-GCM using a non-extractable device key persisted in IndexedDB. A local write commits the encrypted command and projection atomically. The outbox retains pending, syncing, conflict, and rejected states. Before synchronization, the signed-in browser registers a user-bound ID; owners can revoke or restore that ID from Staff access, and every sync endpoint requires an active record.

## Current offline boundary

- Product creation/duplication and revision-checked product edits, customer creation, shop sales and returns, goods receipts, customer/supplier payments, same-division location transfers, inventory adjustments, fish-farm tank creation, and batch/mortality counts can be queued while their form is already open in an authenticated browser session.
- A duplicated product is a new catalogue definition with a new ID and required new SKU. Brand and optional primary-supplier ID are copied as editable definition fields; an inactive supplier is not copied. The encrypted create command does not include the source product ID, stock balance, or movement history; sync validates the new category, unit, active supplier, SKU/barcode, and price rules before insertion.
- Product edits, brand/primary-supplier changes, and active-state changes update an encrypted local projection and sync as `product.update`. The cloud checks the actor, optimistic revision, current category/unit configuration, active supplier, and latest purchase cost. It appends an audit event for every accepted update and immutable price history when a price changes. An edit from a stale device becomes a retained conflict; the general manager conflict-resolution workflow is still incomplete. Wholesale changes also require `accounting.read`.
- Category additions and activation-state changes are online-only configuration updates with optimistic catalogue revisions and append-only actor history. The sync feed distributes category status to offline caches. Deactivation keeps category definitions and existing product assignments; new direct or synced product records using an inactive category are rejected. A product edit can retain its current inactive category when the category itself is unchanged.
- Aquarium-service job creation and updates can also queue from the open service workspace. Each command keeps its stable job/event IDs and expected revision; a job can carry the ID of a saved customer site selected before going offline. The server rechecks the customer, active site/customer match, assignment, status, checklist, and revision during sync, then snapshots the authoritative current site name/address. If the site was deactivated or moved out of the customer scope before sync, the operation is rejected for review. Service material issues can queue from the open workspace with a stable issue ID and are checked again against the active job, technician assignment, active stocked product, and available service-location stock at sync. Offline issues do not reserve stock across devices and can conflict if stock is no longer available. Charges, expenses, invoices, and payments are not part of this offline workflow.
- Saved service-location and contract administration is online-only and is not accepted by sync push. It requires an owner/manager session; a contract's fee and billing cadence are agreement terms only and do not create invoices or balances.
- A queued sale does not receive a final invoice number or reduce authoritative cloud stock until the server accepts it. Cloud inventory and credit checks run in a transaction when synchronized.
- A queued goods receipt does not increase authoritative stock until accepted.
- A queued inventory transfer does not move or reserve stock until accepted; the server rechecks available source stock when synchronizing.
- Farm tank creation and batch/mortality operations update encrypted local projections while queued. The server syncs them in outbox order, rechecks tank/batch availability, and updates assigned tank counts with batch/event records in MongoDB transactions. Tank status changes require a live connection. Tank volume is reference data, not a stocking threshold; fish-cost postings remain disabled pending accounting policy.
- Service job projections are restricted to the assigned technician. Technicians do not receive job-event history through sync. When a manager reassigns a job, the event feed sends a tombstone for the old technician's cached job; the local sync handler removes that cached row unless it has an unresolved local command. This is a narrow reassignment-revocation path, not general hard-delete support.
- Non-cash sale returns are tentative offline records. The server rechecks prior returns, original sale snapshots, refund tender limits, customer ledger balances, and stock before posting; unresolved returns stay in the outbox. Cash refunds require a live connection and an open same-division cashier session, so the UI does not queue them offline.
- Cash-session close syncs and checks unresolved cash operations in the current browser, including cash-paid purchases and returns linked to that session. The server binds an open session to its registered browser ID and rejects cash operations submitted from another ID. An owner can reassign a session to another active browser registered to the same cashier; the reassignment is audited, but IDs are not cryptographic proof and can be spoofed. The server still cannot inspect another device's unsent outbox, so complete cross-device close reconciliation remains open.
- Non-cash supplier purchase returns are tentative offline records. The server rechecks prior return quantities, original payment tenders, stock availability, supplier payable/advance balances, and carrying value before posting; unresolved returns stay in the outbox. Cash supplier refunds require a live connection and an open same-division cashier session, and the current-browser close check recognizes queued cash-return records.
- Card and bank declarations remain unverified; no card data is collected.
- Authenticated dashboard startup performs a paginated cloud bootstrap, then pulls server change-stream updates while the tab is active. Pull is retried after tab focus and every 30 seconds while the dashboard remains open.
- IndexedDB active projections and pending operations are partitioned by signed-in user. Local unresolved projections are not replaced by cloud updates. On role changes the active cache and cursor are cleared, the encrypted outbox is retained, and server cache is refreshed under the new role.
- The IndexedDB v2 upgrade creates a user-scoped entity table and retains the old encrypted entity table. It associates old projections only when an encrypted outbox operation identifies their owner; the first role-bound refresh clears that unverified cache before downloading the current authorized view. The encrypted outbox is retained.
- Sync checks `/api/sync/status` as a cloud/API health check. A false `navigator.onLine` value alone does not prevent a network attempt. Retryable uploads use exponential backoff, and browsers with the Web Locks API serialize sync per user across tabs.
- The service worker caches only the public shell (`/`, `/login`, `/setup`, `/offline`, and manifest), never APIs or authenticated dashboard pages.

This is not full offline operation. Offline use requires the dashboard form to have been opened while online. Refreshing or reopening the dashboard offline, offline login/authorization, cryptographic device credentials, stock allocations, manager conflict resolution, general physical-delete tombstones, and local recovery export/import are not implemented. Device IDs are user-scoped, revocable allowlist entries but are not proof of hardware identity or possession. A revocation cannot erase data while the browser is offline. The service worker does not cache private SSR pages to avoid leaking customer or financial data. The current operation-by-operation status is in [OFFLINE-CAPABILITY-MATRIX.md](OFFLINE-CAPABILITY-MATRIX.md).

## Synchronization sequence

```mermaid
sequenceDiagram
  participant UI as Authenticated browser session
  participant IDB as Encrypted IndexedDB
  participant API as Sync push endpoint
  participant Pull as Bootstrap and change feed
  participant DB as MongoDB Atlas
  UI->>IDB: Commit operation and local projection
  UI->>API: Push stable operation IDs and payloads
  API->>DB: Authenticate, authorize, validate, transact, write receipt
  DB-->>API: Acknowledgement or conflict/rejection
  API-->>UI: Per-operation outcome and server document number
  UI->>IDB: Reconcile acknowledgement; retain failed operations
  UI->>Pull: Bootstrap or pull authorized user changes
  Pull->>DB: Scan initial records or resume change stream
  Pull-->>UI: Role-filtered entities and signed cursor
  UI->>IDB: Apply entities and cursor atomically; skip pending records
```

Accepted push types include customer creation, product creation/upsert-as-insert and revisioned product updates, shop sales and returns, purchases/goods receiving and supplier returns, customer and supplier payments, same-division inventory transfers, inventory adjustments, farm tank creation and production/mortality, and aquarium-service job create/update commands. Saved service locations and contracts are not accepted push types. Other enum values are rejected as unsupported. Tank creation plus subsequent batch operations are applied in queued order; tank status updates are online-only. Product and service job updates use revision and event-ID checks; accepted price changes append history. Product conflicts still lack a dedicated manager resolution workflow. Service reassignment revocation can remove the former technician's job projection. Pull is documented in [SYNCHRONIZATION-PROTOCOL.md](SYNCHRONIZATION-PROTOCOL.md), including its live-scan, tombstone, device authorization, and deployment acceptance limits.
