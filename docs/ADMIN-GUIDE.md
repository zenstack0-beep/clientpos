# Administrator guide (current scope)

- Configure a customer-owned Blue Water database per environment. Never use a RetailPro/POS360 database or the existing legacy Vercel variable without approved verification.
- Set `MONGODB_URI`, `MONGODB_DATABASE`, `AUTH_SECRET`, `INITIAL_ADMIN_SETUP_TOKEN`, and `APP_URL` in the server environment. Use a temporary one-time setup token and remove it after owner initialization.
- First setup creates named unique/query indexes before its transaction, then atomically creates the owner, business config, three divisions, default physical locations, roles, catalogue config, chart of accounts, and versioned migration records. Index creation is repeatable and does not delete records; resolve duplicate-key errors by reviewing source records, never by automatic deletion. It does not create demonstration transactions.
- Custom role editing, inventory category/unit configuration, backup, tax, and device administration screens are not available yet.
- Owners can now create staff accounts with built-in roles, change roles, enable/disable accounts, and revoke active sessions from **Staff access**. Custom permission editing, password reset, MFA, and device management remain unavailable.
- Reconcile inventory balances to movements and customer/supplier balances to invoices and allocations manually before production. Automated reconciliation reports are not implemented.
- Keep a verified database backup before any schema migration and follow the rollback instructions.
