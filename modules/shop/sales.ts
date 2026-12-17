import { createHash, randomUUID } from 'node:crypto';
import Decimal from 'decimal.js';
import { Decimal128, type ClientSession, type Db } from 'mongodb';
import { decimal, money, quantity } from '@/lib/financial/decimal';
import { hasPermission } from '@/lib/auth/permissions';
import { applyChequeClearingMigration, chequeClearingAccountId } from '@/migrations/0025-cheque-clearing-account';
import { appendJournalEntry } from '@/modules/accounting/ledger';
import { findOpenCashSession } from '@/modules/accounting/cash-sessions';
import { issueAtBookValue } from '@/modules/costing/weighted-average';
import type { SaleDraft } from '@/lib/validation/sale';
import { posPriceTier, resolvePosUnitPrice } from '@/lib/shop/pos-price';
import { settlePosTender } from './pos-tender';
import { allocateInvoiceDiscount } from './invoice-math';
import { allocateMarginSafeBillDiscount, amountForPosDiscount, posMarginHeadroom, validatePosDiscountLimit } from './pos-discounts';
import { defaultBusinessSettings, readBusinessSettings } from '@/lib/settings/business-settings';

type SaleActor = { id: string; role: string; deviceId?: string };
type ExistingSale = { id: string; payloadHash: string; createdByUserId: string; invoiceNumber: string; totalAmount: Decimal128; paidAmount: Decimal128; dueAmount: Decimal128; cashChangeAmount?: Decimal128 };
type SaleProduct = {
  id: string; name: string; sku: string; barcode?: string; type: string; unitId: string; active: boolean;
  trackStock: boolean; retailPrice: Decimal128; wholesalePrice?: Decimal128; cost?: Decimal128;
};

const paymentAccount: Record<SaleDraft['payments'][number]['method'], string> = {
  cash: 'account-1000', card: 'account-1020', bank_transfer: 'account-1010', cheque: chequeClearingAccountId, customer_advance: 'account-2100'
};

function moneyString(value: Decimal): string { return value.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2); }
function payloadHash(draft: SaleDraft): string { return createHash('sha256').update(JSON.stringify(draft)).digest('hex'); }
function decimalText(value: unknown, fallback = '0'): string {
  if (value && typeof value === 'object' && 'toString' in value) return String(value);
  return typeof value === 'string' || typeof value === 'number' ? String(value) : fallback;
}

export type ServiceSaleSource = {
  jobId: string; jobNumber: string; site: string; notes: string;
  lines: Array<{ id: string; description: string; quantity: string; unitPrice: string }>;
};

// This metadata is derived by the service invoice handler, never accepted by the POS API.
export async function createSaleInTransaction(database: Db, session: ClientSession, actor: SaleActor, draft: SaleDraft, service?: ServiceSaleSource) {
  const guardShopMargin = !service && draft.divisionId === 'aquarium-shop';
  const saleHash = service ? createHash('sha256').update(JSON.stringify([draft, service])).digest('hex') : payloadHash(draft);
  const sales = database.collection<ExistingSale & Record<string, unknown>>('sales');
  const duplicate = await sales.findOne({ id: draft.saleId }, { session });
  if (duplicate) {
    if (duplicate.createdByUserId !== actor.id || duplicate.payloadHash !== saleHash) throw new Error('SALE_ID_CONFLICT');
    return { saleId: duplicate.id, invoiceNumber: duplicate.invoiceNumber, totalAmount: decimalText(duplicate.totalAmount), paidAmount: decimalText(duplicate.paidAmount), dueAmount: decimalText(duplicate.dueAmount), changeAmount: decimalText(duplicate.cashChangeAmount, '0.00'), duplicate: true };
  }

  const divisions = database.collection('divisions');
  const division = await divisions.findOne({ id: draft.divisionId, active: true }, { session, projection: { _id: 0, id: 1 } });
  if (!division) throw new Error('DIVISION_UNAVAILABLE');
  const location = await database.collection('inventory_locations').findOne({ id: draft.locationId, active: true, divisionIds: draft.divisionId }, { session, projection: { _id: 0, id: 1 } });
  if (!location) throw new Error('LOCATION_UNAVAILABLE');

  let customer: { id: string; type: string; creditLimit: Decimal128; active: boolean } | null = null;
  if (draft.customerId) {
    customer = await database.collection<{ id: string; type: string; creditLimit: Decimal128; active: boolean }>('customers').findOne({ id: draft.customerId, active: true }, { session, projection: { _id: 0, id: 1, type: 1, creditLimit: 1, active: 1 } });
    if (!customer) throw new Error('CUSTOMER_UNAVAILABLE');
  }

  const config = await database.collection<{ _id: string; units: Array<{ id: string; precision: number }> }>('catalog_config').findOne({ _id: 'main' }, { session, projection: { units: 1 } });
  if (!config && !service) throw new Error('CATALOG_CONFIGURATION_UNAVAILABLE');
  const businessConfig = await database.collection<{ _id: string; settings?: unknown }>('business_config').findOne({ _id: 'main' }, { session, projection: { settings: 1 } });
  const businessSettings = businessConfig?.settings ? readBusinessSettings(businessConfig.settings) : defaultBusinessSettings;
  const products = database.collection<SaleProduct>('products');
  const balances = database.collection<Record<string, unknown> & { _id: string }>('stock_balances');
  const movements = database.collection('inventory_movements');
  const lines: Array<Record<string, unknown> & { afterItemDiscount: Decimal; quantity: Decimal; stockCost: Decimal; marginCost: Decimal | null }> = [];
  let totalCost = new Decimal(0);

  if (service) for (const line of service.lines) {
    const amount = quantity(line.quantity, 3);
    const price = money(line.unitPrice);
    const gross = money(amount.times(price));
    if (!amount.gt(0) || price.lt(0)) throw new Error('SERVICE_INVOICE_LINE_INVALID');
    lines.push({ productId: line.id, name: line.description, sku: '', type: 'service', unitId: '', trackStock: false,
      quantity: amount, unitPrice: price.toFixed(2), grossAmount: gross.toFixed(2), itemDiscountAmount: '0.00',
      stockUnitCost: '0.00000000', costOfGoodsSold: '0.00', afterItemDiscount: gross, stockCost: new Decimal(0), marginCost: null });
  }
  for (let index = 0; !service && index < draft.items.length; index++) {
    const requested = draft.items[index];
    const product = await products.findOne({ id: requested.productId, active: true }, { session, projection: { _id: 0, id: 1, name: 1, sku: 1, barcode: 1, type: 1, unitId: 1, active: 1, trackStock: 1, retailPrice: 1, wholesalePrice: 1, cost: 1 } });
    if (!product) throw new Error('PRODUCT_UNAVAILABLE');
    const unit = config?.units.find(row => row.id === product.unitId);
    if (!unit) throw new Error('PRODUCT_UNIT_UNAVAILABLE');
    const itemQuantity = quantity(requested.quantity, unit.precision);
    if (itemQuantity.lte(0)) throw new Error('INVALID_QUANTITY');
    const chosenPrice = guardShopMargin ? resolvePosUnitPrice(product, customer?.type) : customer?.type === 'wholesale' && product.wholesalePrice ? product.wholesalePrice.toString() : product.retailPrice.toString();
    if (chosenPrice === null) throw new Error(customer?.type === 'wholesale' ? 'WHOLESALE_PRICE_UNAVAILABLE' : 'PRODUCT_PRICE_UNAVAILABLE');
    const unitPrice = money(chosenPrice);
    const gross = money(itemQuantity.times(unitPrice));
    const itemDiscount = requested.discount ? amountForPosDiscount(requested.discount, gross) : money(requested.discountAmount);
    if (itemDiscount.isNegative() || itemDiscount.gt(gross)) throw new Error('INVALID_DISCOUNT');
    if (itemDiscount.gt(0) && !hasPermission(actor.role, 'sales.discount')) throw new Error('DISCOUNT_NOT_AUTHORIZED');

    let issueCost = new Decimal(0), unitCost = new Decimal(0);
    let marginCost = product.cost == null ? null : money(itemQuantity.times(product.cost.toString()));
    if (product.trackStock) {
      const balanceId = `${product.id}|${draft.locationId}`;
      const balance = await balances.findOne({ _id: balanceId }, { session });
      if (!balance) throw new Error('INSUFFICIENT_STOCK');
      const onHandText = decimalText(balance.onHand);
      const reserved = decimal(decimalText(balance.reserved));
      const offlineAllocated = decimal(decimalText(balance.offlineAllocated));
      const available = decimal(onHandText).minus(reserved).minus(offlineAllocated);
      if (available.lt(itemQuantity)) throw new Error('INSUFFICIENT_STOCK');
      const historicalAverage = decimal(decimalText(balance.weightedAverageCost));
      const issued = issueAtBookValue({
        quantity: onHandText, averageUnitCost: historicalAverage.toFixed(8),
        ...(balance.stockValue == null ? {} : { stockValue: decimalText(balance.stockValue) })
      }, itemQuantity.toFixed(unit.precision));
      issueCost = decimal(issued.costOfIssue);
      unitCost = decimal(issued.unitCostOfIssue);
      marginCost = balance.weightedAverageCost == null && balance.stockValue == null ? null :
        Decimal.max(issueCost, money(historicalAverage.times(itemQuantity)));
      await balances.replaceOne({ _id: balanceId }, {
        ...balance,
        onHand: Decimal128.fromString(issued.remaining.quantity),
        weightedAverageCost: Decimal128.fromString(issued.remaining.averageUnitCost),
        stockValue: Decimal128.fromString(issued.remaining.stockValue),
        revision: Number(balance.revision || 0) + 1,
        updatedAt: new Date()
      }, { session });
      await movements.insertOne({
        id: randomUUID(), operationId: draft.saleId, lineId: String(index), productId: product.id,
        divisionId: draft.divisionId, locationId: draft.locationId, kind: 'issue',
        quantityDelta: Decimal128.fromString(itemQuantity.negated().toFixed(unit.precision)),
        unitCost: Decimal128.fromString(unitCost.toFixed(8)), totalCost: Decimal128.fromString(issueCost.toFixed(2)),
        sourceType: 'sale', sourceId: draft.saleId, occurredAt: new Date(draft.occurredAt || Date.now()), createdAt: new Date()
      }, { session });
      totalCost = totalCost.plus(issueCost);
    }
    if (guardShopMargin && itemDiscount.gt(posMarginHeadroom(gross, marginCost))) throw new Error('DISCOUNT_EXCEEDS_MARGIN');
    lines.push({
      productId: product.id, name: product.name, sku: product.sku, type: product.type, unitId: product.unitId,
      trackStock: product.trackStock,
      quantity: itemQuantity, unitPrice: chosenPrice, grossAmount: moneyString(gross),
      itemDiscountAmount: moneyString(itemDiscount), stockUnitCost: unitCost.toFixed(8), costOfGoodsSold: moneyString(issueCost),
      afterItemDiscount: gross.minus(itemDiscount), stockCost: issueCost, marginCost
    });
  }

  const subtotal = lines.reduce((sum, line) => sum.plus(line.afterItemDiscount), new Decimal(0));
  const invoiceDiscount = draft.invoiceDiscountSelection ? amountForPosDiscount(draft.invoiceDiscountSelection, subtotal) : money(draft.invoiceDiscount);
  if (invoiceDiscount.isNegative() || invoiceDiscount.gt(subtotal)) throw new Error('INVALID_DISCOUNT');
  if (invoiceDiscount.gt(0) && !hasPermission(actor.role, 'sales.discount')) throw new Error('DISCOUNT_NOT_AUTHORIZED');
  const grossTotal = lines.reduce((sum, line) => sum.plus(String(line.grossAmount)), new Decimal(0));
  const discountTotal = invoiceDiscount.plus(lines.reduce((sum, line) => sum.plus(String(line.itemDiscountAmount)), new Decimal(0)));
  validatePosDiscountLimit(discountTotal, grossTotal, businessSettings.maxCashierDiscountPercent);
  const shares = guardShopMargin
    ? allocateMarginSafeBillDiscount(lines.map(line => posMarginHeadroom(line.afterItemDiscount, line.marginCost)), invoiceDiscount)
    : allocateInvoiceDiscount(lines.map(line => line.afterItemDiscount), invoiceDiscount);
  const finalLines = lines.map((line, index) => {
    const share = shares[index];
    const netAmount = money(line.afterItemDiscount.minus(share));
    const quantityAmount = line.quantity as Decimal;
    const costAmount = line.stockCost as Decimal;
    if (netAmount.lt(costAmount)) {
      if (businessSettings.belowCostPolicy === 'strict') throw new Error('BELOW_COST_BLOCKED');
      if (!hasPermission(actor.role, 'sales.price.override')) throw new Error('BELOW_COST_NOT_AUTHORIZED');
    }
    return {
      productId: line.productId, name: line.name, sku: line.sku, type: line.type, unitId: line.unitId, trackStock: line.trackStock,
      quantity: Decimal128.fromString(quantityAmount.toFixed(3)), unitPrice: Decimal128.fromString(String(line.unitPrice)),
      grossAmount: Decimal128.fromString(String(line.grossAmount)),
      discountAmount: Decimal128.fromString(money(decimal(String(line.itemDiscountAmount)).plus(share)).toFixed(2)),
      netAmount: Decimal128.fromString(netAmount.toFixed(2)),
      stockUnitCost: Decimal128.fromString(String(line.stockUnitCost)), costOfGoodsSold: Decimal128.fromString(costAmount.toFixed(2))
    };
  });
  const totalAmount = finalLines.reduce((sum, line) => sum.plus(line.netAmount.toString()), new Decimal(0));
  if (totalAmount.lte(0)) throw new Error('SALE_TOTAL_INVALID');

  const tender = settlePosTender(totalAmount, draft.payments, !service && draft.divisionId === 'aquarium-shop');
  const appliedPayments = tender.payments;
  const customerBalance = customer ? await database.collection<{ customerId: string; balance: Decimal128; advance?: Decimal128 }>('customer_balances').findOne({ customerId: customer.id }, { session }) : null;
  const advancePayment = appliedPayments.filter(payment => payment.method === 'customer_advance').reduce((sum, payment) => sum.plus(payment.amount), new Decimal(0));
  if (advancePayment.gt(0)) {
    if (!customer) throw new Error('CUSTOMER_REQUIRED_FOR_ADVANCE');
    const availableAdvance = decimal(customerBalance?.advance?.toString() || '0');
    if (advancePayment.gt(availableAdvance)) throw new Error('CUSTOMER_ADVANCE_INSUFFICIENT');
    await database.collection('customer_balances').updateOne({ customerId: customer.id }, { $inc: { advance: Decimal128.fromString(advancePayment.negated().toFixed(2)) }, $set: { updatedAt: new Date() } }, { session });
  }
  const paymentsTotal = tender.paid;
  const cashAmount = tender.appliedCash;
  let cashSession: Awaited<ReturnType<typeof findOpenCashSession>> = null;
  if (cashAmount.gt(0)) {
    if (!draft.cashSessionId) throw new Error('CASH_SESSION_REQUIRED');
    cashSession = await findOpenCashSession(database, session, actor.id, draft.cashSessionId, draft.divisionId, actor.deviceId || '');
    if (!cashSession) throw new Error('CASH_SESSION_UNAVAILABLE');
    if (cashSession.locationId !== draft.locationId) throw new Error('CASH_SESSION_UNAVAILABLE');
  }
  const dueAmount = money(totalAmount.minus(paymentsTotal));
  if (dueAmount.gt(0)) {
    if (!customer) throw new Error('CUSTOMER_REQUIRED_FOR_CREDIT');
    if (!hasPermission(actor.role, 'sales.credit')) throw new Error('CREDIT_NOT_AUTHORIZED');
    const availableCredit = decimal(customer.creditLimit.toString()).minus(decimal(customerBalance?.balance?.toString() || '0'));
    if (dueAmount.gt(availableCredit)) throw new Error('CUSTOMER_CREDIT_LIMIT');
    await database.collection('customer_balances').updateOne(
      { customerId: customer.id },
      { $setOnInsert: { customerId: customer.id, createdAt: new Date() }, $inc: { balance: Decimal128.fromString(dueAmount.toFixed(2)) }, $set: { updatedAt: new Date() } },
      { upsert: true, session }
    );
  }

  const payments = appliedPayments.map(payment => ({
    id: randomUUID(), method: payment.method, amount: Decimal128.fromString(money(payment.amount).toFixed(2)),
    status: payment.method === 'cash' ? 'recorded' : payment.method === 'customer_advance' ? 'allocated' : 'unverified', recordedAt: new Date()
  }));
  const now = new Date();
  const occurredAt = new Date(draft.occurredAt || now);
  const year = occurredAt.getUTCFullYear();
  const counterId = `sales-${year}`;
  await database.collection<{ _id: string; value: number; createdAt?: Date }>('document_counters').updateOne({ _id: counterId }, { $inc: { value: 1 }, $setOnInsert: { createdAt: now } }, { upsert: true, session });
  const counter = await database.collection<{ _id: string; value: number }>('document_counters').findOne({ _id: counterId }, { session });
  if (!counter) throw new Error('INVOICE_NUMBER_UNAVAILABLE');
  const invoiceNumber = `${businessSettings.invoicePrefix}-${year}-${String(counter.value).padStart(6, '0')}`;
  const paidAmount = money(paymentsTotal);
  const storedCost = money(totalCost);
  const sale = {
    id: draft.saleId, invoiceNumber, payloadHash: saleHash, divisionId: draft.divisionId, locationId: draft.locationId,
    cashSessionId: cashSession?.id || null,
    ...(draft.divisionId === 'aquarium-shop' ? { saleType: posPriceTier(customer?.type) } : {}),
    customerId: customer?.id || null, customerName: customer ? (await database.collection('customers').findOne({ id: customer.id }, { session, projection: { name: 1 } }))?.name || '' : 'Walk-in customer',
    items: finalLines, subtotalAmount: Decimal128.fromString(money(subtotal).toFixed(2)),
    discountAmount: Decimal128.fromString(invoiceDiscount.toFixed(2)), totalAmount: Decimal128.fromString(totalAmount.toFixed(2)),
    paidAmount: Decimal128.fromString(paidAmount.toFixed(2)), dueAmount: Decimal128.fromString(dueAmount.toFixed(2)),
    costOfGoodsSold: Decimal128.fromString(storedCost.toFixed(2)), payments, notes: draft.notes,
    ...(tender.change.gt(0) ? { cashTenderedAmount: Decimal128.fromString(tender.cashTendered.toFixed(2)), cashChangeAmount: Decimal128.fromString(tender.change.toFixed(2)) } : {}),
    ...(service ? { serviceJobId: service.jobId, serviceJobNumber: service.jobNumber, serviceSite: service.site } : {}),
    createdByUserId: actor.id, originMode: draft.originMode, revision: 1, occurredAt, createdAt: now
  };
  await sales.insertOne(sale, { session });

  if (cashAmount.gt(0) && cashSession) {
    const sessionUpdate = await database.collection('cash_sessions').updateOne(
    { id: cashSession.id, cashierUserId: actor.id, deviceId: cashSession.deviceId, status: 'open' },
    { $inc: { cashSales: Decimal128.fromString(cashAmount.toFixed(2)) }, $set: { updatedAt: now } },
    { session }
    );
    if (sessionUpdate.matchedCount !== 1) throw new Error('CASH_SESSION_UNAVAILABLE');
  }

  if (appliedPayments.some(payment => payment.method === 'cheque')) await applyChequeClearingMigration(database, session, now);
  const journalLines: Array<{ accountId: string; debit: string; credit: string; divisionId: string; memo?: string }> = [];
  for (const payment of appliedPayments) journalLines.push({ accountId: paymentAccount[payment.method], debit: money(payment.amount).toFixed(2), credit: '0.00', divisionId: draft.divisionId, memo: payment.method });
  if (dueAmount.gt(0)) journalLines.push({ accountId: 'account-1100', debit: dueAmount.toFixed(2), credit: '0.00', divisionId: draft.divisionId, memo: 'Customer receivable' });
  journalLines.push({ accountId: 'account-4000', debit: '0.00', credit: totalAmount.toFixed(2), divisionId: draft.divisionId, memo: service ? 'Aquarium service revenue' : 'Net sales' });
  if (storedCost.gt(0)) {
    journalLines.push({ accountId: 'account-5000', debit: storedCost.toFixed(2), credit: '0.00', divisionId: draft.divisionId, memo: 'Cost of goods sold' });
    journalLines.push({ accountId: 'account-1200', debit: '0.00', credit: storedCost.toFixed(2), divisionId: draft.divisionId, memo: 'Inventory issued' });
  }
  await appendJournalEntry(database, session, { transactionId: draft.saleId, divisionId: draft.divisionId, occurredAt, description: service ? `Aquarium service invoice ${invoiceNumber} · ${service.jobNumber}` : `Sale ${invoiceNumber}`, lines: journalLines });
  return { saleId: draft.saleId, invoiceNumber, totalAmount: totalAmount.toFixed(2), paidAmount: paidAmount.toFixed(2), dueAmount: dueAmount.toFixed(2), changeAmount: tender.change.toFixed(2), duplicate: false };
}
