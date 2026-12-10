# Database schema (implemented slice)

All collections are scoped to a dedicated Blue Water database. Initial setup creates no sample customers, products, stock, invoices, payments, or balances. MongoDB Decimal128 stores money, unit costs, and quantities in authoritative records; JSON responses use strings.

| Collection | Current purpose | Mutation policy |
|---|---|---|
| `users` | Login identity, password hash, role, session version | Password hashes only; unique normalized username |
| `business_config` | Name, LKR, Asia/Colombo timezone, language, colors | Owner-managed configuration |
| `divisions` | Aquarium Shop, Fish Farm, Aquarium Service | Stable IDs, active state |
| `inventory_locations` | Main Warehouse, Shop, Farm, Service, In-Transit | Physical location, separate from division |
| `roles` | Default role grants | Initialized with owner; dynamic role editor not implemented |
| `chart_of_accounts` | Initial accounting accounts plus bank/card/advance/cash-variance accounts | Additive `$setOnInsert` versioned migrations; account 4100 remains sales returns and account 4300 records cash overages |
| `catalog_config` | Product categories and units | Owner configuration workflow incomplete |
| `products` | Shared product catalogue and latest purchase cost/prices | Unique SKU/barcode indexes; sale snapshots retain cost/price |
| `customers` | Shared customer directory and credit limit | Active records; no merge workflow |
| `suppliers` | Supplier directory | Unique normalized name |
| `stock_balances` | Per-product/location on-hand, reservations, offline allocations, weighted-average cost and value | Transactionally updated projection; no reconciliation tool yet |
| `inventory_movements` | Append-only receipts, issues, transfers, adjustments, returns, and consumption ledger | Unique transaction/line key; migration 0013 indexes recent history by location and time |
| `inventory_transfers` | Immutable same-division location transfer record | Unique transfer ID/number; paired transfer-out/in movements |
| `inventory_adjustments` | Immutable single-product count correction, found stock, damage/loss, opening balance, or other adjustment | Unique adjustment ID/number; paired stock projection, movement, and journal entry |
| `sales` | Immutable shop invoice, line snapshots, payment declarations, due and COGS | Idempotent sale ID and invoice number |
| `purchases` | Goods receipt and supplier invoice snapshots, costs and payment details, optional cash-session linkage for cash-paid portions | Idempotent purchase ID; unique supplier invoice; cash-session reference is written only for cash tender |
| `sale_returns`, `purchase_returns` | Immutable return line, tender/credit, actor, and source-invoice snapshots; cash sale and purchase returns reference the cashier session | Unique return ID/number; source history indexes; versioned migrations 0009/0010 |
| `customer_balances` | Customer receivable and advance projection | Updated with sales and receipts; reconcile to source transactions |
| `supplier_balances` | Supplier payable and advance projection | Updated with purchases and payments; reconcile to source transactions |
| `customer_payments`, `supplier_payments` | Payment receipts, invoice allocations, and optional cash-session linkage | Idempotent payment IDs, append-only receipts; cash payments require an open session owned by the acting cashier |
| `cash_registers` | Default Aquarium Shop counters, Fish Farm office till, and Aquarium Service desk till | Migration 0014 seeds with `$setOnInsert`; no counters are removed automatically |
| `cash_sessions` | Cashier opening float, registered browser ID, cash POS sales, customer receipts, supplier payments, cash customer refunds, cash supplier-return refunds, drawer movements, close count and approval state | One open session per cashier/counter; cashier/browser-scoped writes; versioned migration 0014; additive optional device and supplier-return fields; close-date lookup index in 0016 |
| `cash_session_events` | Append-only owner audit events when an open session is reassigned to another active browser of its cashier | Idempotent event `_id`, session/time history index; additive migration 0016; no cash totals or journals are changed by reassignment |
| `cash_entries` | Append-only cash-in/out/expense drawer events | Idempotent event ID, session history index; each movement is posted to the journal transactionally |
| `farm_tanks` | Fish-farm tank/pond master, physical volume in litres, status, and tracked live-fish count | Unique ID and normalized name per division; count changes with batch production/mortality in the same transaction |
| `farm_tank_events` | Append-only tank creation and status-change history | Unique event ID and tank/time index; status changes never delete history |
| `fish_batches`, `farm_events` | Production batches and immutable production/mortality records; newly assigned batches carry a tank ID | Idempotent IDs; assigned production/mortality increments/decrements the tank count transactionally; biological asset costing remains pending policy |
| `payment_allocations`, `supplier_payment_allocations` | FIFO allocation of receipts to open invoices | Unique payment/invoice pair |
| `journal_entries` | Balanced immutable double-entry postings | Unique source transaction; corrections need reversals (not yet implemented) |
| `sync_operations` | Idempotent push receipt per operation | Unique operation ID; created atomically with supported commands |
| `sync_conflicts` | User-scoped safe summaries for rejected/conflicted operations | Unique `_id` per user/operation; migration 0011 adds a user/status/history lookup index; raw payloads are not stored |
| `sync_devices` | User-bound browser sync registration, label, active/revoked state, and last-seen time | MongoDB `_id` is the browser UUID; migration 0012 indexes owner, active state, and last-seen; owner can revoke/restore without deleting history |
| `document_counters` | Transactional sale, purchase, and payment number counters | Incremented within the source transaction |
| `auth_attempts` | Hashed-identity login rate limit buckets | TTL cleanup by expiration |
| `schema_migrations` | Applied initial business, account, operational-index, farm, and synchronization migration IDs | Additive repeatable history through version 0017 |
| `system_locks` | Singleton lock for serialized owner-managed staff changes | Seeded at initial setup; never auto-deleted |

## Transaction flows

- Shop sale: validate division/location/customer/pricing/stock/permissions; issue stock at location weighted-average cost; insert movement and immutable sale; update receivable projection; append journal; assign invoice number in one MongoDB transaction.
- Purchase receipt: validate supplier/product/units; allocate invoice discount and landed costs; update weighted-average stock and latest purchase cost (never selling price); validate the open same-cashier/same-division session when a cash amount is paid; insert receipt movement and purchase; update supplier payable; append journal and reduce session expected cash by the cash portion; assign purchase number in one transaction.
- Purchase return: validate the original invoice, remaining line quantities, same-tender refund limit or supplier credit, and unreserved/unallocated stock; for cash, require the acting cashier's open same-division session; reduce inventory at current carrying value; update payable and supplier advance; record any purchase return value variance; insert immutable return, movement, journal, and supplier-return cash inflow atomically.
- Inventory transfer: validate both active locations in the same division and available source stock; apply the source weighted-average cost at destination; update both location balances and write paired movements plus an immutable transfer record in one transaction. Same-division transfers do not create accounting revenue or expense.
- Inventory adjustment: validate an active division/location and tracked product; require a unit cost for an increase, value decreases at current weighted-average cost, and prohibit decreases below reservations/offline allocations. Update stock, append an immutable adjustment and movement, and post inventory-gain or shrinkage accounting in one transaction.
- Customer/supplier payment: allocate FIFO against open invoices in one division; reduce balance and add any excess to advances; insert receipt/allocation; append journal in one transaction. Cash tender additionally requires the acting cashier's open session in the same division; customer receipts increase the drawer and supplier payments decrease it atomically.
- Cash drawer movement: record a bank-to-drawer transfer, drawer-to-bank transfer, or petty-cash expense; update the open cashier session and append the balanced account 1000/1010 or 1000/6000 journal entry atomically. Cash customer refunds reduce expected drawer cash, while cash supplier-return refunds increase it in a separate optional aggregate. Manager approval of a closing difference posts account 6200 for shortages or account 4300 for overages against cash. Cash refunds are online-only; transaction-date and cross-device offline close reconciliation remain incomplete.
- Fish-farm production and mortality: assign new batches to an active tank and transactionally adjust its tracked live-fish count with the batch and immutable event. Tank creation and status changes append history. Existing free-text tank labels are not auto-linked, physical volume is recorded in litres without inferring safe fish density, and no production costs/journals are posted pending approved biological-asset accounting policy.
- Customer/supplier statement: read up to 250 recent invoices and 250 receipts/payments, calculate running balances with decimal arithmetic, and derive the opening balance from the current account projection so older activity is carried forward.

## Index policy

Versions 4, 6, 7, 9–14, and 16–17 create operational, inventory, return, conflict, device, movement-history, cash-session, audit-history, close-date report, and farm infrastructure indexes idempotently during first-owner setup, outside the transaction and before business records are inserted. Versions 9/10/14 also seed additive return/variance accounts. Version 5 seeds the serialized staff-administration lock inside setup. Migrations use stable names; no destructive index operation or collection deletion is automated. Before any existing environment with records is upgraded, verify the backup and inspect duplicate-key or index-name conflicts. Existing Blue Water workspaces use explicit migration scripts after backup verification.

No migration is needed for optional purchase/refund cash-session fields or the browser binding because MongoDB documents are additive; `$inc` initializes the supplier-return total on first use. Existing unbound open sessions are bound to the first valid registered browser that uses or closes them, or an owner may reassign one to another active browser belonging to that cashier. Reassignments append to `cash_session_events`; existing purchase, return, and session records and totals are not rewritten. Migration 0016 adds audit-history and close-date lookup indexes. Migration 0017 adds farm tank indexes; no existing batch labels or counts are changed. No migration has been run against Atlas yet. The local development target has only received a read-only ping.
