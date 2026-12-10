# Offline capability matrix

This matrix describes the current implementation, not the full offline scope in the production plan. Offline recording is available only after a user signed in and opened the relevant workspace while online. Reconnection triggers server validation and synchronization. **Pending server validation does not mean a manager approved the operation.** No listed flow reserves stock or customer credit for a disconnected device.

| Operation | Current classification | What is stored locally | Reconnection behavior and limits |
|---|---|---|---|
| Product creation | Recorded offline, pending server validation | Encrypted product command and optimistic projection | Server checks the current role and catalog uniqueness; product edits/imports are not covered by the insert-only sync command |
| Customer creation | Recorded offline, pending server validation | Encrypted customer command and optimistic projection | Server checks the current role and shared-directory constraints; customer edits and merge are not covered |
| Shop sale | Recorded offline, pending server validation | Encrypted sale command and provisional local record | Cloud rechecks prices, role, customer credit, stock, cash-session/device conditions, and idempotency. No stock/credit allocation is made on the device; invoice numbering and authoritative balances wait for acceptance |
| Non-cash sale return | Recorded offline, pending server validation | Encrypted return command and provisional local record | Cloud rechecks source-sale quantities, tender limits, balances, and stock before posting. Cash refunds are online-only |
| Goods receipt / purchase | Recorded offline, pending server validation | Encrypted purchase command and provisional local record | Cloud rechecks supplier, products, costs, payment and cash-session conditions. Stock/payables change only after acceptance |
| Customer or supplier payment | Recorded offline, pending server validation | Encrypted payment command and provisional receipt | Cloud rechecks invoices, division, tender, cash session, and balances. No credit allocation is reserved offline |
| Same-division inventory transfer | Recorded offline, pending server validation | Encrypted transfer command and provisional transfer | Cloud rechecks active locations and available stock. Stock is not reserved while disconnected |
| Single-product stock adjustment | Recorded offline, pending server validation | Encrypted adjustment command and provisional adjustment | Cloud rechecks role, stock, cost, reservations, and allocations. No quantity is reserved offline |
| Farm tank creation | Recorded offline, pending server validation | Encrypted tank command and local tank projection | Cloud validates names and creates its audit event. Tank status changes are online-only |
| Farm production / mortality | Recorded offline, pending server validation | Encrypted event command and provisional batch/event projection | Cloud checks the batch and active tank, then updates counts transactionally. Biological costing is not implemented |
| Service job create/update | Recorded offline, pending server validation | Encrypted job command and provisional job projection; an optional saved-site ID is included | Cloud rechecks current role, shared customer, active linked site, technician, status transition, checklist and expected revision. A linked site is snapshotted from current server data. No invoice or customer credit is posted |
| Service material issue | Recorded offline, pending server validation | Encrypted issue command and provisional service-material issue projection | Cloud rechecks service role, assigned job, non-terminal status, active stocked product, configured unit precision, and stock after reservations/offline allocations; accepted issue decreases the Aquarium Service location balance and posts job cost and one journal entry. Offline use does not reserve stock across devices; insufficient stock becomes a conflict for review |
| Saved service locations and contract terms | Online-only | Nothing is queued | Owner/manager changes require live authorization; these records are not accepted by sync push. Contract billing cadence is descriptive only and creates no invoice |
| Service month calendar | Online-only | Nothing is queued; scheduled jobs are read from the server | Owners/managers see the service schedule; technicians see only their assigned jobs. Month/day links navigate the read-only view; job edits remain in the service workspace |
| Supplier creation and directory edits | Online-only in current sync implementation | Nothing is queued | Supplier commands are not accepted by the sync endpoint |
| Cash refunds, tank status changes, staff/device administration, setup and authentication changes | Online-only | Nothing is queued | These require live authorization and authoritative state |
| Dashboard reload/login, server-rendered statements and reports | Online-only | Public shell only; private page data is not cached | A previously open workspace can queue supported forms, but reopening the authenticated app offline is unsupported |
| Photos, attachments, recurring service visits, contract invoice generation, and full farm/service costing | Not implemented | No local attachment or recurring-job repository | Requires future storage, authorization, sync, retry, and retention work |

## Classification summary

- **Fully supported offline:** none. The app does not support offline login or reopening the private dashboard, and server acceptance is required for authoritative records.
- **Supported offline with stock or credit allocation:** none. The current system does not reserve stock or credit across disconnected devices.
- **Recorded offline, pending server validation:** the selected catalog, sales, purchasing, payment, inventory, farm, service-job, and service-material commands listed above.
- **Online-only for security or authoritative validation:** the operations listed above, plus reports and unsupported commands.

The encrypted browser outbox can retain unresolved commands and show sync errors, but the product does not yet provide a complete manager conflict-resolution workflow, durable recovery export, device-to-device visibility, strict multi-collection snapshot, or generalized physical-delete tombstones. See [offline architecture](OFFLINE-ARCHITECTURE.md) and [synchronization protocol](SYNCHRONIZATION-PROTOCOL.md).
