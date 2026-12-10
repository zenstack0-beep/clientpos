import type { ClientSession, Db } from 'mongodb';

type IndexSpec = {
  collection: string;
  keys: Record<string, 1 | -1>;
  options: { name: string; unique?: boolean; sparse?: boolean; expireAfterSeconds?: number; partialFilterExpression?: Record<string, unknown> };
};

// Names and definitions for indexes previously created by the connection layer are kept verbatim so
// MongoDB recognizes them as existing indexes during this repeatable migration.
const indexes: IndexSpec[] = [
  { collection: 'users', keys: { usernameNormalized: 1 }, options: { name: 'users_username_unique', unique: true } },
  { collection: 'auth_attempts', keys: { expiresAt: 1 }, options: { name: 'auth_attempts_ttl', expireAfterSeconds: 0 } },
  { collection: 'sync_operations', keys: { operationId: 1 }, options: { name: 'sync_operation_unique', unique: true } },
  { collection: 'sync_operations', keys: { userId: 1, createdAt: -1 }, options: { name: 'sync_user_created' } },
  { collection: 'inventory_movements', keys: { productId: 1, locationId: 1, createdAt: -1 }, options: { name: 'inventory_product_location_time' } },
  { collection: 'inventory_movements', keys: { operationId: 1, lineId: 1 }, options: { name: 'inventory_operation_line_unique', unique: true } },
  { collection: 'inventory_movements', keys: { productId: 1, locationId: 1, occurredAt: -1 }, options: { name: 'ix_inventory_movement_occurred' } },
  { collection: 'journal_entries', keys: { transactionId: 1 }, options: { name: 'journal_transaction_unique', unique: true } },
  { collection: 'stock_balances', keys: { productId: 1, locationId: 1 }, options: { name: 'stock_product_location_unique', unique: true } },
  { collection: 'sales', keys: { id: 1 }, options: { name: 'sales_id_unique', unique: true } },
  { collection: 'sales', keys: { invoiceNumber: 1 }, options: { name: 'sales_invoice_unique', unique: true } },
  { collection: 'sales', keys: { divisionId: 1, occurredAt: -1 }, options: { name: 'sales_division_occurred' } },
  { collection: 'sales', keys: { createdByUserId: 1, createdAt: -1 }, options: { name: 'sales_creator_created' } },
  { collection: 'sales', keys: { customerId: 1, occurredAt: -1, createdAt: -1 }, options: { name: 'ix_sales_customer_statement' } },
  { collection: 'customer_balances', keys: { customerId: 1 }, options: { name: 'customer_balance_unique', unique: true } },
  { collection: 'supplier_balances', keys: { supplierId: 1 }, options: { name: 'supplier_balance_unique', unique: true } },
  { collection: 'suppliers', keys: { normalizedName: 1 }, options: { name: 'supplier_name_unique', unique: true } },
  { collection: 'suppliers', keys: { id: 1 }, options: { name: 'uq_suppliers_id', unique: true } },
  { collection: 'purchases', keys: { id: 1 }, options: { name: 'purchase_id_unique', unique: true } },
  { collection: 'purchases', keys: { purchaseNumber: 1 }, options: { name: 'uq_purchases_number', unique: true } },
  { collection: 'purchases', keys: { supplierId: 1, supplierInvoiceNumber: 1 }, options: { name: 'purchase_supplier_invoice_unique', unique: true } },
  { collection: 'purchases', keys: { divisionId: 1, occurredAt: -1 }, options: { name: 'purchase_division_occurred' } },
  { collection: 'purchases', keys: { supplierId: 1, occurredAt: -1, createdAt: -1 }, options: { name: 'ix_purchases_supplier_statement' } },
  { collection: 'customer_payments', keys: { id: 1 }, options: { name: 'customer_payment_id_unique', unique: true } },
  { collection: 'customer_payments', keys: { receiptNumber: 1 }, options: { name: 'uq_customer_receipt_number', unique: true } },
  { collection: 'customer_payments', keys: { customerId: 1, occurredAt: -1, createdAt: -1 }, options: { name: 'ix_customer_payments_statement' } },
  { collection: 'supplier_payments', keys: { id: 1 }, options: { name: 'supplier_payment_id_unique', unique: true } },
  { collection: 'supplier_payments', keys: { receiptNumber: 1 }, options: { name: 'uq_supplier_receipt_number', unique: true } },
  { collection: 'supplier_payments', keys: { supplierId: 1, occurredAt: -1, createdAt: -1 }, options: { name: 'ix_supplier_payments_statement' } },
  { collection: 'payment_allocations', keys: { paymentId: 1, saleId: 1 }, options: { name: 'payment_sale_allocation_unique', unique: true } },
  { collection: 'payment_allocations', keys: { saleId: 1 }, options: { name: 'ix_customer_sale_allocations' } },
  { collection: 'supplier_payment_allocations', keys: { paymentId: 1, purchaseId: 1 }, options: { name: 'payment_purchase_allocation_unique', unique: true } },
  { collection: 'supplier_payment_allocations', keys: { purchaseId: 1 }, options: { name: 'ix_supplier_purchase_allocations' } },
  { collection: 'products', keys: { skuNormalized: 1 }, options: { name: 'products_sku_unique', unique: true } },
  { collection: 'products', keys: { id: 1 }, options: { name: 'uq_products_id', unique: true } },
  { collection: 'products', keys: { barcode: 1 }, options: { name: 'products_barcode_unique', unique: true, partialFilterExpression: { barcode: { $type: 'string' } } } },
  { collection: 'products', keys: { active: 1, category: 1, name: 1 }, options: { name: 'products_catalog_active_category' } },
  { collection: 'customers', keys: { id: 1 }, options: { name: 'uq_customers_id', unique: true } },
  { collection: 'customers', keys: { normalizedName: 1, createdAt: -1 }, options: { name: 'customers_name_recent' } }
];

/** Create indexes outside transactions, then record this migration in the setup transaction. */
export async function ensureOperationalIndexes(database: Db) {
  for (const index of indexes) await database.collection(index.collection).createIndex(index.keys, index.options);
}

export async function recordOperationalIndexesMigration(database: Db, session: ClientSession, now = new Date()) {
  await database.collection<{ _id: string; version: number; appliedAt: Date; description: string }>('schema_migrations').updateOne(
    { _id: '0004-operational-indexes' },
    { $setOnInsert: { version: 4, appliedAt: now, description: 'Create repeatable business keys and ledger/query indexes' } },
    { upsert: true, session }
  );
}
