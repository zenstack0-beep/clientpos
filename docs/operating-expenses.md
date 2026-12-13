# Blue Water operating expenses

- The Expenses workspace records Shop, Farm, and Aquarium Service operating costs separately. It uses the existing accounting read/post role grants and requires an online connection.
- Salary and purchases stay in their original registers. The Service Diesel register reuses the existing fuel records, not another collection. Shop-to-Service stock transfers represent internal inventory value, not a new expense. External Service purchases use posted Service supplier receipts, not a second manual entry.
- A Fish Farm feed or fry cost may be recorded manually only if it was not entered as a purchase. The form requires that confirmation; it does not treat a matching amount or note as proof that two entries are the same.
- Manual figures and linked register figures stay separate. No money is sent, no accounting/cash/bank entries are added, and no stock changes are made. Manual records capture the operator/date and a decimal amount with an optional receipt reference. Repeating the same save after an uncertain connection is idempotent.
