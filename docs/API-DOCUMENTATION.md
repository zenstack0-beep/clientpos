# API documentation (current implementation)

All business endpoints run on the Node.js runtime, validate JSON with Zod, require the signed `bw_session` cookie, enforce role permissions, and return `Cache-Control: no-store` on reads/mutations. Mutating routes reject cross-origin requests when an Origin header is present. Money and quantities cross JSON boundaries as decimal strings.

## Authentication

| Method | Path | Permission | Purpose |
|---|---|---|---|
| POST | `/api/auth/setup` | One-time setup token | Creates first owner and initial configuration transactionally |
| POST | `/api/auth/login` | Public with rate limit | Username/password login |
| POST | `/api/auth/logout` | Signed session | Clears cookie |
| GET | `/api/auth/session` | Signed session | Returns current non-sensitive user identity |
| GET/POST | `/api/admin/users` | `users.manage` | List staff metadata or create an account with a built-in role |
| PATCH | `/api/admin/users/{userId}` | `users.manage` | Change built-in role or active status; revokes sessions and protects the last active owner |
| GET | `/api/admin/devices` | `devices.manage` | List registered browser devices and their signed-in accounts |
| PATCH | `/api/admin/devices/{deviceId}` | `devices.manage` | Revoke or restore a browser's sync authorization |

Password reset, MFA, cryptographic device credentials, and custom role editing are not implemented. A browser registers its random ID after authenticated sign-in; owner revocation blocks future sync but does not remotely erase its offline cache.

## Business routes

| Method | Path | Permission | Purpose |
|---|---|---|---|
| GET/POST | `/api/products` | `products.read` / `products.manage` | Search catalogue and create product with optional brand and primary supplier; selected suppliers must be active. Supplier links are returned only to `suppliers.manage` users |
| GET | `/api/products/export` | `products.read` | Stream the complete cloud catalogue as formula-safe CSV; inactive products are omitted unless the user can manage products, cost/wholesale fields require `accounting.read`, and supplier details are not exported |
| GET/PATCH | `/api/products/{productId}` | `products.read` / `products.manage` | Read product and price history; revisioned metadata/brand/supplier/price/active-state edits with append-only audit. Supplier links are returned only to `suppliers.manage` users; wholesale edits additionally require `accounting.read`; edits can also queue through `/api/sync/push` while offline |
| POST | `/api/catalog/categories` | `products.manage` | Add, activate, or deactivate a category with an expected catalogue revision and append-only event; category changes require a live connection |
| POST | `/api/products/import/preview` | `products.manage` | Check up to 100 validated CSV product codes against the current catalogue; read-only duplicate preview |
| GET | `/api/products/imports` | `products.manage` | Read the 10 latest completed CSV import audit summaries, including row-level skipped reasons |
| GET/POST | `/api/customers` | `customers.read` / `customers.manage` | Search directory and create customer |
| GET/POST | `/api/suppliers` | `suppliers.manage` | Search directory and create supplier |
| GET/POST | `/api/sales` | `sales.read.all` or own / `sales.create` | Read recent invoices or post transactional shop sale |
| POST | `/api/sales/{saleId}/returns` | `sales.refund` | Process a partial/full return with original-cost stock restoration, a cash refund linked to the cashier's open same-division session, or card/bank refund/customer credit, and balanced journal posting |
| GET/POST | `/api/purchases` | `purchases.manage` | Read recent receipts or receive a supplier invoice; cash payment portions require the acting cashier's open session in the same division and browser, reducing expected cash atomically |
| POST | `/api/purchases/{purchaseId}/returns` | `purchases.manage` | Return received goods with tender-limited refund or supplier credit; cash refunds require the acting cashier's open same-division session and browser and credit its expected cash |
| POST | `/api/payments/customer` | `customers.payment` | Apply receipt FIFO to open invoices; excess becomes customer advance; cash requires an open same-division cashier session on the registered browser and increases its expected drawer balance |
| POST | `/api/payments/supplier` | `suppliers.payment` | Apply payment FIFO to open invoices; excess becomes supplier advance; cash requires an open same-division cashier session on the registered browser and decreases its expected drawer balance |
| GET/POST | `/api/cash-sessions` | `sales.create`; drawer moves also require `cash.drawer.move`; approval requires `sales.refund`; browser reassignment requires `devices.manage` | Read scoped counter/session history; opening registers and binds the browser; only that browser ID can post drawer activity or close; manager approval journals a variance; owners can reassign an open session to another active browser of the same cashier with an audit event |
| GET/POST | `/api/inventory/transfers` | `inventory.transfer` | List recent transfers or move one product between two locations in the same division |
| GET/POST | `/api/inventory/adjustments` | `inventory.adjust` | List recent adjustments or add/remove one product at one location with a reason |
| GET/POST | `/api/farm/tanks` | `farm.manage` | Read fish-farm tanks and history or create a tank/pond; tank creation can be queued offline and later synced |
| PATCH | `/api/farm/tanks/{tankId}` | `farm.manage` | Change a tank status with append-only audit; a tank with tracked fish cannot be deactivated |
| GET/POST | `/api/farm/batches` | `farm.manage` | Read farm batches/events or register production and mortality; new production batches must reference an active tank |
| POST | `/api/service/jobs` | `service.manage` | Create a job for an active shared customer, optionally linking an active saved site whose authoritative name/address are snapshotted, plus schedule, optional technician, and bounded checklist |
| PATCH | `/api/service/jobs/{jobId}` | `service.manage` | Reschedule, assign, progress, checklist, note, completion acknowledgement, or cancel using an expected revision and idempotent event ID |
| POST | `/api/service/jobs/{jobId}/materials` | `service.manage` + `inventory.consume` | Issue one stocked product from the Aquarium Service location to a non-terminal job; stock, job cost, movement, event, and ledger post transactionally |
| GET/POST | `/api/service/locations` | `service.manage` / `service.manage` (owner or manager) | List saved customer sites or create a site with contact and access details |
| PATCH | `/api/service/locations/{locationId}` | `service.manage` (owner or manager) | Update, deactivate, or reactivate a site with revision and append-only history; sites with current contracts cannot be deactivated |
| GET/POST | `/api/service/contracts` | `service.manage` / `service.manage` (owner or manager) | List or create a monthly-fee service agreement for a saved site, with billing cadence/day, term, visit cadence, assignee and payment terms |
| PATCH | `/api/service/contracts/{contractId}` | `service.manage` (owner or manager) | Edit terms, renew, suspend, resume, or cancel with an expected revision and append-only history |
| POST | `/api/sync/push` | Per-operation permission | Push up to 50 supported durable operations |

| POST | `/api/sync/devices/register` | Signed-in session | Register or refresh the current user-bound browser device before sync |
| POST | `/api/sync/bootstrap` | Authenticated, per-collection read permission | Read authorized initial data in 50-record pages and receive signed bootstrap/pull cursors |
| POST | `/api/sync/pull` | Authenticated, current role/device-bound cursor | Resume authorized insert/update/replace changes from a MongoDB change stream |
| POST | `/api/sync/status` | Authenticated active device | Read the current user's acknowledgement/conflict counts and readable collection list |
| POST | `/api/sync/conflicts` | Authenticated active device | Read only the current user's saved rejection/conflict summaries |

Product CSV uploads are parsed in the browser from a downloadable template. An accepted subset of valid rows is queued as one encrypted `product.import` command; the server revalidates the entire batch and inserts all accepted products plus the completed audit record in one transaction. A code collision at synchronization rejects the whole batch. Invalid rows can be skipped only after their line-level reasons are shown to the user. Files are limited to 1 MB and 100 product rows.

The inventory balance page is server-rendered behind `inventory.read`. Adjustment decreases cannot consume reserved or offline-allocated stock; increases require a unit cost. Both directions write an immutable movement and accounting entry. Cash-session support is an online partial workflow: cash POS sales, cash portions of goods receipts, customer receipts, supplier payments, and customer/supplier return cash refunds require the cashier's open session; drawer transfers/expenses post balanced journals, and non-zero close differences require manager approval. Cash operations use the registered browser ID in `x-blue-water-device-id`; synced operations use the authorized device ID in the sync batch. Owners can recover an open session by assigning it to another active registered browser of that cashier; each reassignment is append-only in `cash_session_events`. These IDs are client-generated and spoofable, so reassignment is an operational recovery path, not cryptographic device proof. The cash-register page includes close-date daily totals by division and cashier; transaction-date and cross-device cash reconciliation remain outstanding. The farm module supports tank/pond creation, status history, tank-linked production and mortality counts, and offline tank creation; tank status changes are online-only. Existing free-text batch tank labels are not automatically linked, capacity litres do not set a stocking limit, and production/mortality accounting remains pending policy. The service module supports scheduled jobs linked to saved customer sites, saved customer service locations, monthly-fee contract terms, a read-only month calendar, and product issues from the Aquarium Service inventory location. Locations/contracts are owner/manager-only, online-only, and audited. A linked job snapshots the current site name/address on the server, including when its create command was queued offline; the saved site must still be active for that customer at sync time. Job status/checklist/note/acknowledgement and material-issue commands can queue offline; technicians receive only assigned job projections and do not receive material cost fields. Contract fees and billing dates remain terms only and do not generate invoices or tax; service expense workflows, attachments, recurring visits, profitability reports, and browser acceptance remain incomplete. Cash refunds are not queued offline. Sale void/reversal, multi-product stock counts, internal use, full farm/service workflows, complete reports, cryptographic device credentials, general hard-delete tombstones, and backup APIs are not available or complete. See `SYNCHRONIZATION-PROTOCOL.md` for current bootstrap/change-feed boundaries and acceptance requirements.

Customer and supplier statements are server-rendered at `/dashboard/customers/{customerId}` and `/dashboard/suppliers/{supplierId}`. Customer statements require `customers.read` plus `accounting.read`; supplier statements require `suppliers.manage` plus `accounting.read`. They are not exposed as separate JSON endpoints.

## Sale request

`POST /api/sales` accepts `saleId`, `divisionId`, `locationId`, optional `customerId`, `items` (`productId`, `quantity`, optional `discountAmount`), optional invoice discount, payment lines (`cash`, `card`, `bank_transfer`, `customer_advance`), origin mode, timestamp, and notes. For cash tender, the client also sends `x-blue-water-device-id`; the server verifies it is registered to the signed-in user and matches the session's browser ID. Server-side catalogue price is authoritative. Discounts and below-cost sales require role grants. Insufficient available stock aborts the transaction.

`POST /api/sales/{saleId}/returns` accepts a stable `returnId`, division, distinct invoice `lineIndex`/quantity pairs, refund method (`cash`, `card`, `bank_transfer`, `customer_credit`), reason, origin mode, timestamp, and notes. Cash refunds also require a registered matching browser ID in `x-blue-water-device-id`. The server enforces outstanding returned quantity and tender limits. Customer credit reduces the original invoice receivable first, with excess retained as customer advance. Sale rows are not overwritten; return, inventory, allocation, balance, journal, and sync receipt records are additive.

## Purchase request

`POST /api/purchases` accepts `purchaseId`, supplier and supplier invoice identifiers, division/location, product quantity/cost lines, freight/other landed costs, invoice discount, cash/bank/supplier-advance payment lines, `cashSessionId` when any cash amount is paid, origin mode, timestamp, and notes. A cash session must be open, owned by the acting cashier, in the purchase division, and assigned to the registered browser ID sent in `x-blue-water-device-id`. The service writes stock, weighted-average cost, supplier payable, receipt, journal, and cash drawer reduction atomically. Offline cash receipts retain the session ID in the outbox and are included in the current browser's close preflight; cross-device close reconciliation remains unsupported.

`POST /api/purchases/{purchaseId}/returns` accepts `returnId`, division, distinct purchase `lineIndex`/quantity pairs, refund method (`cash`, `bank_transfer`, `supplier_credit`), `cashSessionId` for cash refunds, reason, origin mode, timestamp, and notes. Cash refunds also require a registered matching browser ID in `x-blue-water-device-id`. Cash/bank refunds cannot exceed the original amount paid by the same method. Cash refunds are online-only, require an open same-cashier/same-division session, and increase that drawer's supplier-return-refund total atomically. Supplier credit lowers the remaining invoice payable first and records any excess as supplier advance. Returned stock is removed at current carrying value and the variance against the supplier return amount is posted to account 5200. Returns are immutable; the API does not rewrite the original purchase.

`POST /api/service/jobs/{jobId}/materials` accepts `issueId`, `jobId`, fixed `divisionId: "aquarium-service"`, `productId`, positive decimal `quantity`, optional timestamp, and origin mode. The server fixes the inventory location to `aquarium-service`, verifies both service/inventory permissions and current technician assignment, rejects terminal jobs and non-stock products, applies unit precision, and checks on-hand stock after reservations and offline allocations. It writes an immutable issue and inventory movement, updates the job's material cost total, appends a job event, and posts Dr COGS / Cr Inventory once in a single transaction. Online retries are idempotent; costs are omitted from technician responses. An offline `inventory.consume` command is revalidated at sync and may conflict if service stock was consumed elsewhere before sync.

No request accepts payment card numbers or payment credentials. Card/bank values are manual unverified declarations.
