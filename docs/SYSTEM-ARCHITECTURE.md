# System architecture

Blue Water uses a modular monolith: Next.js App Router pages and Node Route Handlers share domain services; MongoDB Atlas stores authoritative cloud records; a browser PWA uses encrypted IndexedDB and an operation outbox for selected pending work. Domain services own validation and accounting/inventory rules. Route handlers authenticate, authorize, validate, and call those services.

```mermaid
flowchart LR
  Browser[Responsive PWA] --> UI[Next.js App Router]
  UI --> Local[IndexedDB entity cache and outbox]
  UI --> API[Node Route Handlers]
  API --> Auth[Authentication and permissions]
  API --> Domain[Business domain services]
  Domain --> Inventory[Inventory ledger and costing]
  Domain --> Finance[Double-entry accounting]
  Domain --> Mongo[(MongoDB Atlas)]
  Local -->|idempotent push for supported operations| API
```

The cloud data layer rejects database names containing RetailPro/POS360 identifiers. Development currently targets `blue_water_aquarium_dev`; preview and production names and connection configuration must be explicitly isolated before deployment.

## Current implementation boundary

Implemented workflows: first-owner setup and login, signed cookie sessions, owner-managed built-in staff roles with session revocation, initial divisions and locations, versioned chart-of-accounts/index/access-lock migrations, product/customer/supplier records, transactional shop sale and purchase receipt posting, same-division single-product stock transfers, weighted-average stock balances, FIFO customer/supplier payment allocation, advances, balanced journal validation/posting, printable sale invoices, protected customer/supplier running statements, encrypted IndexedDB outbox push for selected commands, and a quantity-only fish batch/mortality register with transaction-backed synchronization.

Partially implemented: online cash sessions support default counters in all three divisions, cash POS sales, customer receipts, supplier payments, cash refunds, drawer transfers/expenses, and count-difference approval. Cash refunds require the server and are not queued offline; pending-operation-safe close and daily reports remain open. Remaining Fish Farm workflows (tanks, feeding, growth, treatment, costing, harvest, sales and reports), Aquarium Service workflows, exchanges, multi-line/cross-division transfers, stock counts, statement exports and aging, general expense workflows, full accounting/reporting, custom role/permission editor, cryptographic device credentials, offline stock allocation, conflict resolution UI, backup automation, and monitoring are incomplete. After a prior normal online sign-in, cached profile continuation after reload and the encrypted offline workspace are available; the local profile does not create a server session. Browser sync IDs can be enrolled and revoked by an owner but are not hardware-bound credentials. The service worker caches only the public shell and immutable application assets, never private routes or API responses. Farm monetary valuation is intentionally unassigned until its accounting policy is confirmed.
