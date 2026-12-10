# Accounting rules (implemented slice)

## Confirmed defaults

- Currency is LKR and calculations use `decimal.js`; stored monetary amounts use MongoDB Decimal128.
- No VAT/tax registration is assumed. Tax calculation is not implemented pending accountant approval.
- Every posted journal must have at least two valid lines and equal debits/credits. Journal documents are immutable and unique by source transaction.
- Sale returns are posted as separate immutable records. Debit sales returns and allowances; refund the original selected tender, or apply customer credit against the invoice receivable and record any remainder as customer advance. If tracked stock is returned, debit inventory and credit COGS at the original sale cost snapshot.
- Purchase returns are posted as separate immutable records. Cash/bank refunds cannot exceed the remaining original tender. A cash refund requires the acting cashier's open same-division session, is online-only, and increases expected drawer cash in the same transaction. Supplier credit reduces the original invoice payable where still open and records any excess as supplier advance. Inventory is credited at its current carrying value; account 5200 records the difference between the return credit and inventory carrying value. Closed periods and manual journals are not implemented yet.

## Implemented postings

- Sale: Dr cash/bank/card-clearing for payment lines, Dr accounts receivable for credit, Cr net sales. For tracked stock, Dr COGS and Cr inventory at the location's weighted-average cost.
- Goods receipt: Dr inventory at landed cost, Cr cash/bank for paid amounts, Cr accounts payable for the remainder. A cash portion requires the acting cashier's open same-division session and reduces its expected drawer balance in the same transaction. Supplier advances applied to a receipt credit the supplier-advance asset.
- Customer receipt: Dr cash/bank/card-clearing, Cr receivable for FIFO invoice allocations, and Cr customer advances for excess. Cash receipts require the acting cashier's open session in the same division and increase that drawer's expected cash in the same transaction.
- Supplier payment: Dr payables for FIFO invoice allocations, Dr supplier advances for excess, and Cr cash/bank. Cash payments require the acting cashier's open session in the same division and reduce that drawer's expected cash in the same transaction.
- Cash drawer transfer in/out: Dr cash and Cr bank for bank withdrawals into the drawer; Dr bank and Cr cash for drawer deposits. A petty-cash expense debits operating expenses and credits cash. A manager-approved count shortage debits account 6200 and credits cash; an overage debits cash and credits account 4300. Each post is immutable and idempotent under its source event/session. Expected cash adds cash sales, customer receipts, cash received on supplier returns, and cash-in, then subtracts cash paid on goods receipts, supplier cash payments, cash refunds, cash-out, and expenses.
- Applying a customer advance to a sale debits the customer-advance liability and credits sales as part of the normal invoice posting.
- Sale return: Dr sales returns and allowances; Cr cash/card-clearing/bank according to the original tender, or Cr receivables/customer advances for a customer-credit note. Cash refunds require the acting cashier's open same-division session and reduce its expected cash in the same transaction. For restocked items, Dr inventory and Cr COGS using the historical sale cost.
- Purchase return: Dr cash/bank for the same-tender refund, or Dr accounts payable and supplier advances for a supplier-credit note; Cr inventory at current carrying value. A cash refund increases the linked session's separate supplier-return-refund total. Account 5200 balances any difference between the supplier credit/refund and inventory value removed. Bank refunds are marked unverified.

Card/bank transactions are marked unverified because no payment gateway is connected. They must be reconciled manually. Cash refunds are online-only; offline cross-device cash-session close reconciliation remains unimplemented. The cash-register daily summary groups complete sessions by their close date in Asia/Colombo and totals expected cash, counted cash, and variances. It is an operational session report, not a transaction-date cash ledger or accounting reconciliation.

## Required accountant review

Validate account mapping, fiscal-year numbering, tax treatment, opening balances, farm production/biological asset costing, expense capitalization, and period-close policy before production use. The cash drawer uses one configured bank account and one operating expense account pending a full account-selection workflow. Cash/card/bank refund amounts are restricted to remaining paid amounts by the same tender; cash refunds are linked to an open session, while card/bank refunds remain unverified. No balance sheet, cash-flow, trial-balance, or P&L report is available yet.
