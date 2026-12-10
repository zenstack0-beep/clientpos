# Inventory and costing rules (implemented slice)

- Inventory is keyed by product and physical location; a division is a transaction dimension, not a storage location.
- `stock_balances` is a transactionally updated projection. `inventory_movements` stores receipts, sale issues and returns, adjustments, and paired location-transfer movements with source transaction and line IDs.
- Purchase receipts recalculate moving weighted average at a location: `(old quantity × old average + received quantity × landed unit cost) / new quantity`.
- Invoice discounts and freight/other landed costs are allocated across received lines. The latest purchase cost is updated separately; retail/wholesale selling prices are never changed by receipt.
- Sale issues use the existing location weighted-average cost and reject stock below reservations/offline allocations. A below-cost net line requires `sales.price.override`.
- A sale return with a recorded stock-tracking snapshot restores stock at the original sale cost snapshot and recalculates the location weighted average. The return reverses COGS at that same historical cost. Invoices without the stock-tracking snapshot are rejected for automatic return and need manual review.
- Same-division location transfers are implemented for one product per transfer. The source weighted-average cost is used at the destination; both location balances and paired movements commit in one transaction, with no revenue or expense recognized.
- Single-product adjustments are implemented for count corrections, found stock, damage/loss, opening balances, or other reasons. Increases require an entered unit cost and recalculate weighted average; decreases use current weighted average and cannot consume reserved/offline-allocated stock. The same transaction stores an immutable adjustment and movement and posts inventory gain or shrinkage to the ledger. Multi-product count sessions, internal consumption, and ledger-vs-projection reconciliation remain unimplemented.
- Device-level offline stock allocations do not exist. Offline sales, transfers, and adjustments remain pending until the server validates current stock; no offline stock is reserved.

Decimal precision: quantity input is limited by the configured unit precision; average unit cost is stored to 8 decimal places; currency is rounded half-up to 2 decimal places.
