# Customer database migrations

Use additive, repeatable migrations with explicit product-scoped IDs, pre-migration backup steps, and documented rollback. Never drop collections or delete customer records automatically. The POS Studio database initializer creates only empty application collections and indexes; it never connects during project generation.
