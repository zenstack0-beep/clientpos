import { productSkuKey } from '@/lib/catalog/product-codes';
import { isAllowedProductBrand, type ProductBrand } from '@/lib/catalog/product-brands';
import { isActiveProductType, type ProductTypeOption } from '@/lib/catalog/product-types';
import { createHash } from 'node:crypto';
import { Decimal128, MongoError, MongoNetworkError, MongoServerSelectionError, type Db } from 'mongodb';
import { decimal } from '@/lib/financial/decimal';
import { hasPermission, type Permission } from '@/lib/auth/permissions';
import { customerSchema } from '@/lib/validation/customer';
import { productSchema, productUpdateCommandSchema } from '@/lib/validation/product';
import { updateProductInTransaction } from '@/modules/catalog/products';
import { productImportRecordSchema } from '@/lib/validation/product-import';
import { importProductsInTransaction } from '@/modules/catalog/product-import';
import { saleSchema } from '@/lib/validation/sale';
import { createSaleInTransaction } from '@/modules/shop/sales';
import { purchaseSchema } from '@/lib/validation/purchase';
import { receivePurchaseInTransaction } from '@/modules/purchasing/receive';
import { customerPaymentSchema, supplierPaymentSchema } from '@/lib/validation/payment';
import { createCustomerPaymentInTransaction, createSupplierPaymentInTransaction } from '@/modules/accounting/payments';
import { transferCommandSchema } from '@/lib/validation/transfer';
import { transferCommandInTransaction } from '@/modules/inventory/transfer';
import { adjustmentSchema } from '@/lib/validation/adjustment';
import { adjustStockInTransaction } from '@/modules/inventory/adjustment';
import type { z } from 'zod';
import { syncPushSchema } from '@/lib/validation/sync';
import { recordFarmMortality, recordFarmProduction } from '@/modules/farm/batches';
import { farmMortalitySchema, farmProductionSchema } from '@/lib/validation/farm';
import { farmTankCreateSchema } from '@/lib/validation/farm';
import { recordFarmTank } from '@/modules/farm/tanks';
import { saleReturnSchema } from '@/lib/validation/sale-return';
import { createSaleReturnInTransaction } from '@/modules/shop/returns';
import { purchaseReturnSchema } from '@/lib/validation/purchase-return';
import { createPurchaseReturnInTransaction } from '@/modules/purchasing/returns';
import { serviceJobCommandSchema } from '@/lib/validation/service';
import { applyServiceJobCommand } from '@/modules/service/jobs';
import { serviceMaterialIssueSchema } from '@/lib/validation/service-materials';
import { issueServiceMaterialInTransaction } from '@/modules/service/materials';
import { businessSettingsCommandSchema } from '@/lib/settings/business-settings';

type SyncBatch = z.infer<typeof syncPushSchema>;
type Operation = SyncBatch['operations'][number];
type Actor = { id: string; name?: string; role: string; deviceId?: string };
type Outcome = { operationId: string; status: 'acked' | 'conflict' | 'rejected' | 'retry'; resultId?: string; sale?: { invoiceNumber: string; totalAmount: string; dueAmount: string }; purchase?: { purchaseNumber: string; totalAmount: string; dueAmount: string }; payment?: { receiptNumber: string; amount: string; appliedAmount: string; advanceAmount: string }; transfer?: { transferNumber: string; quantity: string; totalCost: string }; adjustment?: { adjustmentNumber: string; quantityDelta: string; totalCost: string }; farm?: { recordId: string }; product?: { revision: number }; productImport?: { importId: string; importedCount: number }; serviceJob?: { jobNumber: string }; serviceMaterial?: { totalCost?: string }; saleReturn?: { returnNumber: string; refundAmount: string }; purchaseReturn?: { returnNumber: string; refundAmount: string }; settings?: { revision: number }; error?: string };

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.entries(value).sort(([a],[b]) => a.localeCompare(b)).map(([key, child]) => `${JSON.stringify(key)}:${canonical(child)}`).join(',')}}`;
  return JSON.stringify(value) ?? 'null';
}

function requireAbility(actor: Actor, permission: Permission) {
  if (!hasPermission(actor.role, permission)) throw new Error('This account is not authorized for this operation.');
}

async function applyOperation(database: Db, actor: Actor, operation: Operation): Promise<Outcome> {
  const supported: Record<string, { permission: Permission; collection: string }> = {
    'customer.create': { permission: 'customers.manage', collection: 'customers' },
    'product.upsert': { permission: 'products.manage', collection: 'products' },
    'product.update': { permission: 'products.manage', collection: 'products' },
    'product.import': { permission: 'products.manage', collection: 'products' },
    'sale.create': { permission: 'sales.create', collection: 'sales' },
    'purchase.create': { permission: 'purchases.manage', collection: 'purchases' },
    'customer.payment': { permission: 'customers.payment', collection: 'customer_payments' },
    'supplier.payment': { permission: 'suppliers.payment', collection: 'supplier_payments' },
    'inventory.transfer': { permission: 'inventory.transfer', collection: 'inventory_transfers' },
    'inventory.adjust': { permission: 'inventory.adjust', collection: 'inventory_adjustments' },
    'inventory.consume': { permission: 'inventory.consume', collection: 'service_material_issues' },
    'farm.production': { permission: 'farm.manage', collection: 'fish_batches' },
    'farm.mortality': { permission: 'farm.manage', collection: 'farm_events' },
    'farm.tank.create': { permission: 'farm.manage', collection: 'farm_tanks' },
    'sale.return': { permission: 'sales.refund', collection: 'sale_returns' },
    'purchase.return': { permission: 'purchases.manage', collection: 'purchase_returns' },
    'service.job': { permission: 'service.manage', collection: 'service_jobs' },
    'business.settings': { permission: 'settings.manage', collection: 'business_config' }
  };
  const policy = supported[operation.kind];
  if (!policy) return { operationId: operation.operationId, status: 'rejected', error: 'This operation type is not available for synchronization yet.' };
  if (operation.createdByUserId !== actor.id) return { operationId: operation.operationId, status: 'rejected', error: 'This device operation belongs to another user.' };
  try { requireAbility(actor, policy.permission); }
  catch (error) { return { operationId: operation.operationId, status: 'rejected', error: (error as Error).message }; }
  const recordId = operation.kind === 'business.settings' && operation.payload.recordId === 'main' ? 'main' : typeof operation.payload.recordId === 'string' && /^[0-9a-f-]{36}$/i.test(operation.payload.recordId) ? operation.payload.recordId : '';
  if (!recordId) return { operationId: operation.operationId, status: 'rejected', error: 'The local record ID is invalid.' };
  const transaction = database.client.startSession();
  let resultId = '';
  let saleResult: Outcome['sale'];
  let purchaseResult: Outcome['purchase'];
  let paymentResult: Outcome['payment'];
  let transferResult: Outcome['transfer'];
  let adjustmentResult: Outcome['adjustment'];
  let farmResult: Outcome['farm'];
  let productResult: Outcome['product'];
  let productImportResult: Outcome['productImport'];
  let returnResult: Outcome['saleReturn'];
  let purchaseReturnResult: Outcome['purchaseReturn'];
  let serviceJobResult: Outcome['serviceJob'];
  let serviceMaterialResult: Outcome['serviceMaterial'];
  let settingsResult: Outcome['settings'];
  const payloadHash = createHash('sha256').update(canonical({ kind: operation.kind, divisionId: operation.divisionId, schemaVersion: operation.schemaVersion, payload: operation.payload })).digest('hex');
  try {
    await transaction.withTransaction(async () => {
      const receipts = database.collection<{ operationId: string; userId: string; resultId: string; payloadHash: string; kind: string; divisionId: string; createdAt: Date; sale?: Outcome['sale']; purchase?: Outcome['purchase']; payment?: Outcome['payment']; transfer?: Outcome['transfer']; adjustment?: Outcome['adjustment']; farm?: Outcome['farm']; product?: Outcome['product']; productImport?: Outcome['productImport']; serviceJob?: Outcome['serviceJob']; serviceMaterial?: Outcome['serviceMaterial']; saleReturn?: Outcome['saleReturn']; purchaseReturn?: Outcome['purchaseReturn']; settings?: Outcome['settings'] }>('sync_operations');
      const receipt = await receipts.findOne({ operationId: operation.operationId }, { session: transaction });
      if (receipt) {
        if (receipt.userId !== actor.id) throw new Error('OPERATION_ID_USED');
        if (receipt.payloadHash !== payloadHash) throw new Error('OPERATION_ID_REUSED');
        resultId = receipt.resultId;
        saleResult = receipt.sale;
        purchaseResult = receipt.purchase;
        paymentResult = receipt.payment;
        transferResult = receipt.transfer;
        adjustmentResult = receipt.adjustment;
        farmResult = receipt.farm;
        productResult = receipt.product;
        productImportResult = receipt.productImport;
        returnResult = receipt.saleReturn;
        purchaseReturnResult = receipt.purchaseReturn;
        serviceJobResult = receipt.serviceJob;
        serviceMaterialResult = receipt.serviceMaterial;
        settingsResult = receipt.settings;
        return;
      }
      if (operation.kind !== 'business.settings') {
        const division = await database.collection('divisions').findOne({ id: operation.divisionId, active: true }, { session: transaction, projection: { _id: 0, id: 1 } });
        if (!division) throw new Error('DIVISION_UNAVAILABLE');
      }
      const now = new Date(), collection = database.collection(policy.collection);
      if (operation.kind === 'business.settings') {
        const parsed = businessSettingsCommandSchema.safeParse(operation.payload);
        if (!parsed.success || parsed.data.recordId !== recordId) throw new Error('INVALID_BUSINESS_SETTINGS');
        const businessConfig = database.collection<{ _id: string; revision?: number }>('business_config');
        const existing = await businessConfig.findOne({ _id: 'main' }, { session: transaction, projection: { revision: 1 } });
        if (!existing) throw new Error('BUSINESS_CONFIGURATION_UNAVAILABLE');
        const revision = Number(existing.revision || 0);
        if (revision !== parsed.data.baseRevision) throw new Error('BUSINESS_SETTINGS_REVISION_CONFLICT');
        const saved = await businessConfig.updateOne({ _id: 'main', ...(existing.revision === undefined ? { revision: { $exists: false } } : { revision }) }, {
          $set: { name: parsed.data.businessName, settings: parsed.data.settings, revision: revision + 1, updatedAt: now }
        }, { session: transaction });
        if (saved.matchedCount !== 1) throw new Error('BUSINESS_SETTINGS_REVISION_CONFLICT');
        settingsResult = { revision: revision + 1 };
      } else if (operation.kind === 'customer.create') {
        const parsed = customerSchema.safeParse(operation.payload.record);
        if (!parsed.success) throw new Error('INVALID_CUSTOMER');
        await collection.insertOne({
          id: recordId, name: parsed.data.name, normalizedName: parsed.data.name.toLowerCase(), phone: parsed.data.phone,
          email: parsed.data.email.toLowerCase(), address: parsed.data.address, type: parsed.data.type,
          creditLimit: Decimal128.fromString(parsed.data.creditLimit), active: true, revision: 1, createdBy: actor.id,
          createdAt: now, updatedAt: now, introducedByDivisionId: operation.divisionId
        }, { session: transaction });
      } else if (operation.kind === 'product.import') {
        const parsed = productImportRecordSchema.safeParse(operation.payload.record);
        if (!parsed.success || parsed.data.importId !== recordId || parsed.data.importId !== operation.operationId) throw new Error('INVALID_PRODUCT_IMPORT');
        const result = await importProductsInTransaction(database, transaction, { id: actor.id, name: actor.name || 'Staff' }, operation.divisionId, parsed.data);
        productImportResult = { importId: result.importId, importedCount: result.createdProductCount };
      } else if (operation.kind === 'product.upsert') {
        const parsed = productSchema.safeParse(operation.payload.record);
        if (!parsed.success) throw new Error('INVALID_PRODUCT');
        const config = await database.collection<{ _id: string; categories: string[]; inactiveCategories?: string[]; productTypes?: ProductTypeOption[]; productBrands?: ProductBrand[]; units: Array<{ id: string; precision: number }> }>('catalog_config').findOne({ _id: 'main' }, { session: transaction });
        const unit = config?.units.find(row => row.id === parsed.data.unitId);
        const activeCategories = config?.categories.filter(category => !config.inactiveCategories?.includes(category)) || [];
        if (!activeCategories.includes(parsed.data.category) || !isActiveProductType(parsed.data.type, config) || !isAllowedProductBrand(parsed.data.brand, config) || !unit || decimal(parsed.data.minimumStock).decimalPlaces() > unit.precision) throw new Error('INVALID_PRODUCT_CONFIGURATION');
        if (decimal(parsed.data.retailPrice).lt(parsed.data.cost) || (parsed.data.wholesalePrice && decimal(parsed.data.wholesalePrice).isPositive() && decimal(parsed.data.wholesalePrice).lt(parsed.data.cost))) throw new Error('INVALID_PRODUCT_PRICING');
        const supplier = parsed.data.supplierId ? await database.collection<{ id: string; name: string }>('suppliers').findOne({ id: parsed.data.supplierId, active: true }, { session: transaction, projection: { _id: 0, id: 1, name: 1 } }) : null;
        if (parsed.data.supplierId && !supplier) throw new Error('INVALID_PRODUCT_SUPPLIER');
        await collection.insertOne({
          id: recordId, name: parsed.data.name, sku: parsed.data.sku, skuNormalized: productSkuKey(parsed.data.sku, recordId),
          ...(parsed.data.barcode ? { barcode: parsed.data.barcode } : {}), description: parsed.data.description, brand: parsed.data.brand,
          ...(supplier ? { supplierId: supplier.id, supplierName: supplier.name } : {}),
          category: parsed.data.category, type: parsed.data.type, unitId: parsed.data.unitId,
          cost: Decimal128.fromString(parsed.data.cost), retailPrice: Decimal128.fromString(parsed.data.retailPrice),
          ...(parsed.data.wholesalePrice ? { wholesalePrice: Decimal128.fromString(parsed.data.wholesalePrice) } : {}),
          minimumStock: Decimal128.fromString(parsed.data.minimumStock), trackStock: parsed.data.trackStock,
          active: true, revision: 1, createdBy: actor.id, createdAt: now, updatedAt: now, introducedByDivisionId: operation.divisionId
        }, { session: transaction });
      } else if (operation.kind === 'product.update') {
        const parsed = productUpdateCommandSchema.safeParse(operation.payload.record);
        if (!parsed.success || parsed.data.eventId !== operation.operationId) throw new Error('INVALID_PRODUCT_UPDATE');
        if (parsed.data.changes.wholesalePrice !== undefined && !hasPermission(actor.role, 'accounting.read')) throw new Error('PRODUCT_WHOLESALE_FORBIDDEN');
        const result = await updateProductInTransaction(database, transaction, { id: actor.id, name: actor.name || 'Staff' }, recordId, parsed.data);
        productResult = { revision: result.product.revision };
      } else if (operation.kind === 'sale.create') {
        const parsed = saleSchema.safeParse(operation.payload.record);
        if (!parsed.success || parsed.data.saleId !== recordId || parsed.data.divisionId !== operation.divisionId) throw new Error('INVALID_SALE');
        const result = await createSaleInTransaction(database, transaction, actor, parsed.data);
        saleResult = { invoiceNumber: result.invoiceNumber, totalAmount: result.totalAmount, dueAmount: result.dueAmount };
      } else if (operation.kind === 'purchase.create') {
        const parsed = purchaseSchema.safeParse(operation.payload.record);
        if (!parsed.success || parsed.data.purchaseId !== recordId || parsed.data.divisionId !== operation.divisionId) throw new Error('INVALID_PURCHASE');
        const result = await receivePurchaseInTransaction(database, transaction, actor, parsed.data);
        purchaseResult = { purchaseNumber: result.purchaseNumber, totalAmount: result.totalAmount, dueAmount: result.dueAmount };
      } else if (operation.kind === 'customer.payment') {
        const parsed = customerPaymentSchema.safeParse(operation.payload.record);
        if (!parsed.success || parsed.data.paymentId !== recordId || parsed.data.divisionId !== operation.divisionId) throw new Error('INVALID_PAYMENT');
        const result = await createCustomerPaymentInTransaction(database, transaction, actor, parsed.data);
        paymentResult = { receiptNumber: result.receiptNumber, amount: result.amount, appliedAmount: result.appliedAmount || '0.00', advanceAmount: result.advanceAmount || '0.00' };
      } else if (operation.kind === 'inventory.transfer') {
        const parsed = transferCommandSchema.safeParse(operation.payload.record);
        if (!parsed.success || parsed.data.transferId !== recordId || parsed.data.divisionId !== operation.divisionId) throw new Error('INVALID_TRANSFER');
        const result = await transferCommandInTransaction(database, transaction, actor, parsed.data);
        transferResult = { transferNumber: result.transferNumber, quantity: 'quantity' in result && typeof result.quantity === 'string' ? result.quantity : '', totalCost: 'totalCost' in result && typeof result.totalCost === 'string' ? result.totalCost : '0.00' };
      } else if (operation.kind === 'inventory.adjust') {
        const parsed = adjustmentSchema.safeParse(operation.payload.record);
        if (!parsed.success || parsed.data.adjustmentId !== recordId || parsed.data.divisionId !== operation.divisionId) throw new Error('INVALID_ADJUSTMENT');
        const result = await adjustStockInTransaction(database, transaction, actor, parsed.data);
        adjustmentResult = { adjustmentNumber: result.adjustmentNumber, quantityDelta: 'quantityDelta' in result && typeof result.quantityDelta === 'string' ? result.quantityDelta : '', totalCost: 'totalCost' in result && typeof result.totalCost === 'string' ? result.totalCost : '0.00' };
      } else if (operation.kind === 'farm.tank.create') {
        const parsed = farmTankCreateSchema.safeParse(operation.payload.record);
        if (!parsed.success || parsed.data.tankId !== recordId || parsed.data.divisionId !== operation.divisionId) throw new Error('INVALID_FARM_TANK');
        await recordFarmTank(database, transaction, actor, parsed.data);
        farmResult = { recordId };
      } else if (operation.kind === 'farm.production' || operation.kind === 'farm.mortality') {
        if (operation.kind === 'farm.production') {
          const parsed = farmProductionSchema.safeParse(operation.payload.record);
          if (!parsed.success || parsed.data.batchId !== recordId || parsed.data.divisionId !== operation.divisionId) throw new Error('INVALID_FARM_RECORD');
          await recordFarmProduction(database, transaction, actor, parsed.data);
        } else {
          const parsed = farmMortalitySchema.safeParse(operation.payload.record);
          if (!parsed.success || parsed.data.eventId !== recordId || parsed.data.divisionId !== operation.divisionId) throw new Error('INVALID_FARM_RECORD');
          await recordFarmMortality(database, transaction, actor, parsed.data);
        }
        farmResult = { recordId };
      } else if (operation.kind === 'service.job') {
        const parsed = serviceJobCommandSchema.safeParse(operation.payload.record);
        if (!parsed.success || parsed.data.jobId !== recordId || parsed.data.divisionId !== operation.divisionId) throw new Error('INVALID_SERVICE_JOB');
        const result = await applyServiceJobCommand(database, transaction, { id: actor.id, name: actor.name || 'Staff', role: actor.role }, parsed.data);
        serviceJobResult = { jobNumber: result.job.jobNumber };
      } else if (operation.kind === 'inventory.consume') {
        const parsed = serviceMaterialIssueSchema.safeParse(operation.payload.record);
        if (!parsed.success || parsed.data.issueId !== recordId || parsed.data.divisionId !== operation.divisionId) throw new Error('INVALID_SERVICE_MATERIAL');
        const result = await issueServiceMaterialInTransaction(database, transaction, { id: actor.id, name: actor.name || 'Staff', role: actor.role }, parsed.data);
        serviceMaterialResult = { ...(hasPermission(actor.role, 'accounting.read') ? { totalCost: result.issue.totalCost.toString() } : {}) };
      } else if (operation.kind === 'sale.return') {
        const parsed = saleReturnSchema.safeParse(operation.payload.record);
        if (!parsed.success || parsed.data.returnId !== recordId || parsed.data.divisionId !== operation.divisionId) throw new Error('INVALID_SALE_RETURN');
        const result = await createSaleReturnInTransaction(database, transaction, actor, parsed.data);
        returnResult = { returnNumber: result.returnNumber, refundAmount: result.refundAmount };
      } else if (operation.kind === 'purchase.return') {
        const parsed = purchaseReturnSchema.safeParse(operation.payload.record);
        if (!parsed.success || parsed.data.returnId !== recordId || parsed.data.divisionId !== operation.divisionId) throw new Error('INVALID_PURCHASE_RETURN');
        const result = await createPurchaseReturnInTransaction(database, transaction, actor, parsed.data);
        purchaseReturnResult = { returnNumber: result.returnNumber, refundAmount: result.refundAmount };
      } else {
        const parsed = supplierPaymentSchema.safeParse(operation.payload.record);
        if (!parsed.success || parsed.data.paymentId !== recordId || parsed.data.divisionId !== operation.divisionId) throw new Error('INVALID_PAYMENT');
        const result = await createSupplierPaymentInTransaction(database, transaction, actor, parsed.data);
        paymentResult = { receiptNumber: result.receiptNumber, amount: result.amount, appliedAmount: result.appliedAmount || '0.00', advanceAmount: result.advanceAmount || '0.00' };
      }
      resultId = recordId;
      await receipts.insertOne({ operationId: operation.operationId, userId: actor.id, resultId, payloadHash, kind: operation.kind, divisionId: operation.divisionId, ...(saleResult ? { sale: saleResult } : {}), ...(purchaseResult ? { purchase: purchaseResult } : {}), ...(paymentResult ? { payment: paymentResult } : {}), ...(transferResult ? { transfer: transferResult } : {}), ...(adjustmentResult ? { adjustment: adjustmentResult } : {}), ...(farmResult ? { farm: farmResult } : {}), ...(productResult ? { product: productResult } : {}), ...(productImportResult ? { productImport: productImportResult } : {}), ...(serviceJobResult ? { serviceJob: serviceJobResult } : {}), ...(serviceMaterialResult ? { serviceMaterial: serviceMaterialResult } : {}), ...(returnResult ? { saleReturn: returnResult } : {}), ...(purchaseReturnResult ? { purchaseReturn: purchaseReturnResult } : {}), ...(settingsResult ? { settings: settingsResult } : {}), createdAt: now }, { session: transaction });
    });
    return { operationId: operation.operationId, status: 'acked', resultId, ...(saleResult ? { sale: saleResult } : {}), ...(purchaseResult ? { purchase: purchaseResult } : {}), ...(paymentResult ? { payment: paymentResult } : {}), ...(transferResult ? { transfer: transferResult } : {}), ...(adjustmentResult ? { adjustment: adjustmentResult } : {}), ...(farmResult ? { farm: farmResult } : {}), ...(productResult ? { product: productResult } : {}), ...(productImportResult ? { productImport: productImportResult } : {}), ...(serviceJobResult ? { serviceJob: serviceJobResult } : {}), ...(serviceMaterialResult ? { serviceMaterial: serviceMaterialResult } : {}), ...(returnResult ? { saleReturn: returnResult } : {}), ...(purchaseReturnResult ? { purchaseReturn: purchaseReturnResult } : {}), ...(settingsResult ? { settings: settingsResult } : {}) };
  } catch (error) {
    // Retry ambiguous or transient database failures with the same operation ID.
    // A later replay can return the existing sale without posting stock or cash twice.
    if (['sale.create', 'service.job', 'business.settings'].includes(operation.kind) && (error instanceof MongoNetworkError
      || error instanceof MongoServerSelectionError
      || (error instanceof MongoError && (error.hasErrorLabel('TransientTransactionError') || error.hasErrorLabel('UnknownTransactionCommitResult'))))) {
      return { operationId: operation.operationId, status: 'retry', error: 'Waiting for the server to confirm this operation.' };
    }
    const code = (error as { code?: number }).code;
    const message = (error as Error).message;
    if (code === 11000 || message === 'OPERATION_ID_USED' || message === 'OPERATION_ID_REUSED') return { operationId: operation.operationId, status: 'conflict', error: 'This operation conflicts with an existing record.' };
    if (message === 'PRODUCT_IMPORT_DUPLICATE' || message === 'PRODUCT_IMPORT_ID_CONFLICT') return { operationId: operation.operationId, status: 'conflict', error: 'A product code or import ID was used since preview. No products from this batch were imported; review the CSV and retry.' };
    if (message === 'DIVISION_UNAVAILABLE') return { operationId: operation.operationId, status: 'rejected', error: 'This business division is unavailable.' };
    if (message === 'INVALID_CUSTOMER' || message.startsWith('INVALID_PRODUCT') || message === 'INVALID_SALE' || message === 'INVALID_PURCHASE' || message === 'INVALID_PAYMENT' || message === 'INVALID_ADJUSTMENT') return { operationId: operation.operationId, status: 'rejected', error: 'The local record no longer meets server validation rules.' };
    if (message === 'CASH_REFUND_REQUIRES_ONLINE') return { operationId: operation.operationId, status: 'rejected', error: 'Cash refunds must be posted online with an open drawer session.' };
    if (message === 'SALE_ID_CONFLICT' || message === 'RETURN_ID_CONFLICT' || message === 'RETURN_QUANTITY_EXCEEDS_SOLD' || message === 'RETURN_EXCEEDS_REFUNDABLE_TENDER' || message === 'RETURN_AMOUNT_RECONCILIATION_REQUIRED' || message === 'RETURN_COST_RECONCILIATION_REQUIRED' || message === 'PRODUCT_REVISION_CONFLICT' || message === 'PRODUCT_EVENT_ID_CONFLICT' || message === 'BUSINESS_SETTINGS_REVISION_CONFLICT' || message.startsWith('PURCHASE_RETURN_') || message.startsWith('FARM_') || message.startsWith('SERVICE_JOB_') || message.startsWith('SERVICE_CHECKLIST_') || message.startsWith('SERVICE_TECHNICIAN_') || message.startsWith('SERVICE_MATERIAL_') || message === 'SERVICE_CUSTOMER_UNAVAILABLE' || message === 'SERVICE_ASSIGNMENT_FORBIDDEN' || message === 'SERVICE_DIVISION_UNAVAILABLE' || message === 'SERVICE_INVENTORY_UNAVAILABLE' || message === 'INSUFFICIENT_STOCK' || message === 'CASH_SESSION_UNAVAILABLE' || message === 'CASH_SESSION_REQUIRED' || message === 'CASH_SESSION_DEVICE_MISMATCH' || message === 'CUSTOMER_ADVANCE_INSUFFICIENT' || message === 'SUPPLIER_ADVANCE_INSUFFICIENT' || message.endsWith('LEDGER_RECONCILIATION_REQUIRED')) return { operationId: operation.operationId, status: 'conflict', error: 'This offline transaction needs review before it can be accepted.' };
    if (message === 'WHOLESALE_PRICE_UNAVAILABLE' || message === 'PRODUCT_PRICE_UNAVAILABLE') return { operationId: operation.operationId, status: 'conflict', error: 'A required retail or wholesale price is missing. Ask a manager to check the product price before retrying.' };
    if (message === 'PRODUCT_PRICE_BELOW_COST' || message === 'PRODUCT_CATEGORY_UNAVAILABLE' || message === 'PRODUCT_UNIT_PRECISION_INVALID' || message === 'PRODUCT_NO_CHANGE' || message === 'PRODUCT_WHOLESALE_FORBIDDEN' || message === 'DISCOUNT_EXCEEDS_MARGIN' || message === 'INVALID_DISCOUNT' || message === 'DISCOUNT_NOT_AUTHORIZED' || message === 'DISCOUNT_LIMIT_EXCEEDED' || message === 'BELOW_COST_BLOCKED' || message === 'BELOW_COST_NOT_AUTHORIZED') return { operationId: operation.operationId, status: 'rejected', error: 'The transaction no longer meets current workspace pricing rules.' };
    if (message === 'INVALID_TRANSFER' || message === 'INVALID_FARM_RECORD' || message === 'INVALID_FARM_TANK' || message === 'INVALID_SERVICE_JOB' || message === 'INVALID_SERVICE_MATERIAL' || message === 'INVALID_SALE_RETURN' || message === 'INVALID_PURCHASE_RETURN' || message === 'INVALID_BUSINESS_SETTINGS' || message === 'BUSINESS_CONFIGURATION_UNAVAILABLE') return { operationId: operation.operationId, status: 'rejected', error: 'The local record no longer meets server validation rules.' };
    if (message === 'INVALID_ADJUSTMENT_QUANTITY' || message === 'INVALID_ADJUSTMENT_COST') return { operationId: operation.operationId, status: 'rejected', error: 'The adjustment no longer meets server quantity or cost rules.' };
    return { operationId: operation.operationId, status: 'rejected', error: 'This operation could not be accepted. It remains saved on this device.' };
  } finally { await transaction.endSession(); }
}

export async function pushOperations(database: Db, actor: Actor, operations: Operation[], deviceId?: string) {
  const outcomes: Outcome[] = [];
  const conflicts = database.collection<{ _id: string; userId: string; operationId: string; kind: string; divisionId: string; deviceId: string | null; status: string; message: string; attempts: number; createdAt: Date; updatedAt: Date }>('sync_conflicts');
  for (const operation of operations) {
    const outcome = await applyOperation(database, { ...actor, ...(deviceId ? { deviceId } : {}) }, operation);
    // Older clients already retain operations omitted from the response.
    if (outcome.status === 'retry') continue;
    outcomes.push(outcome);
    const conflictId = `${actor.id}:${operation.operationId}`;
    if (outcome.status === 'acked') {
      await conflicts.deleteOne({ _id: conflictId, userId: actor.id });
    } else {
      await conflicts.updateOne({ _id: conflictId, userId: actor.id }, {
        $set: {
          userId: actor.id, operationId: operation.operationId, kind: operation.kind, divisionId: operation.divisionId,
          deviceId: deviceId || null, status: outcome.status, message: outcome.error || 'This operation needs review.', updatedAt: new Date()
        },
        $setOnInsert: { createdAt: new Date() },
        $inc: { attempts: 1 }
      }, { upsert: true });
    }
  }
  return outcomes;
}
