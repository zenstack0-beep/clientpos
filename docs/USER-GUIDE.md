# User guide (current workflows)

## Sign-in and first setup

An administrator performs first-owner setup once at `/setup` using the temporary setup token and the owner-selected password. Staff sign in at `/login`. There is no default password or password reset flow.

Owners can create staff accounts at **Staff access**, assign a built-in role, and disable or re-enable accounts. Changing a role or status revokes the account's current sessions. At least one active owner must remain; another owner must change the current owner's account.

## Shop POS

Use **Shop POS** to search or scan a product, add lines, select a customer, enter permitted discounts, and enter one or more cash/card/bank/customer-advance amounts. The server selects the catalog price and checks stock, cost, role, and customer credit. Card/bank values are unverified declarations. Posted invoices can be opened from Sales history and printed in the browser. Owners/managers with refund permission can open an invoice, select return quantities, and refund to a remaining original cash/card/bank tender or issue customer credit. The server enforces return quantities, original cost snapshots, and remaining tender balances. Older invoices without a saved stock-tracking snapshot need manual review.

For cash tender, first open **Cash registers**, select an available division counter, and enter the opening float. Cash POS sales, customer receipts, supplier payments, and cash refunds are attached to that cashier's active session in the same division. Expected cash increases for sales and customer receipts, and decreases for supplier payments and refunds. Cash refunds require a live connection so the refund and drawer update together. Authorized cashiers can move cash between the drawer and the recorded bank account or enter a petty-cash expense; these actions post to the ledger. At shift end, enter the actual cash count. The browser syncs and checks unresolved cash operations on that device before submitting the count; it cannot detect offline cash operations queued on another device. A difference remains under manager review; manager approval posts the shortage or overage. Full multi-device close reconciliation and daily cash reports are not available yet.

## Purchases and inventory

Create a supplier, then use Purchases to receive a supplier invoice into a permitted location. Enter item quantities/costs, freight/other landed cost, discount, and payments. The server updates stock, weighted-average cost, payable/advance, and journal transactionally. Open a posted purchase to record a partial or full supplier return. Choose cash/bank refund within the amount originally paid by that method, or supplier credit; supplier credit reduces open payable first and puts any remainder into supplier advance. The server checks available stock and records the return separately. Inventory shows permitted location balances. Owners and managers can use **Move stock between locations** to transfer one product within a division; available source stock and weighted-average cost are checked on the server. They can use **Adjust or count stock** to add or remove one product at a location, record a reason, and add a note. Increases require unit cost; decreases cannot exceed stock available after reservations and offline allocations. The adjustment posts stock and ledger changes together. The Fish farm page currently records production batches and mortality counts; it does not yet value fish or post farm costs. Multi-product count sessions, exchanges, and internal use are not supported yet.

## Customers and suppliers

Use the directories to create records. Authorized staff can receive customer payments or record supplier payments; receipts apply FIFO within the chosen division and excess becomes an advance. Cash transactions require an open same-division session owned by the acting cashier, while card and bank declarations remain unverified. Accounting-authorized users can open a customer's or supplier's statement from the directory to review recent invoices, payments, carried-forward opening balance, and the current running balance. Future-sale use of customer advances is supported; supplier advance use is supported on purchase receipt. Statement views show up to 250 recent invoices and 250 receipts/payments per party.

## Offline behavior

If a business form was already opened while online, selected commands can be saved encrypted on that device while connectivity is lost. This includes non-cash sale returns and fish farm batch/mortality events; they remain pending until server confirmation. Cash refunds need a live connection. Reloading or reopening the dashboard offline is not supported yet.
