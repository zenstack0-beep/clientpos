import Link from 'next/link';
import Decimal from 'decimal.js';
import { z } from 'zod';
import { adjustmentSeed, revisionUnavailable, type SaleRevisionSnapshot } from '@/modules/shop/sale-adjustment-draft';
import { requireUser } from '@/lib/auth/current-user';
import { hasPermission } from '@/lib/auth/permissions';
import { defaultBusinessSettings, readBusinessSettings } from '@/lib/settings/business-settings';
import { canReverseShopSale } from '@/modules/shop/sale-reversal';
import { PosWorkspace } from './pos-workspace';

export const dynamic = 'force-dynamic';

export default async function PosPage({ searchParams }: { searchParams?: Promise<{ adjust?: string; returnTo?: string }> }) {
  const { user, database } = await requireUser();
  if (!hasPermission(user.role, 'sales.create')) return <section className="offline-page"><h1>Access denied</h1><p>Your role cannot create sales.</p><Link href="/dashboard">Back to overview</Link></section>;
  const query = await searchParams;
  const requestedAdjustment = query?.adjust;
  const adjustmentId = z.uuid().safeParse(requestedAdjustment);
  const original = requestedAdjustment && adjustmentId.success && canReverseShopSale(user.role)
    ? await database.collection<SaleRevisionSnapshot>('sales').findOne({ id: adjustmentId.data, divisionId: 'aquarium-shop' })
    : null;
  const adjustmentBlock = (message: string) => <section className="offline-page"><h1>Adjust bill unavailable</h1><p>{message}</p><Link href="/dashboard/sales">Back to Sales &amp; Returns</Link></section>;
  if (requestedAdjustment && !original) return adjustmentBlock('This Shop invoice is unavailable to your account.');
  if (original) {
    const [returned, allocated] = await Promise.all([
      database.collection('sale_returns').findOne({ saleId: original.id }, { projection: { _id: 1 } }),
      database.collection('payment_allocations').findOne({ saleId: original.id }, { projection: { _id: 1 } })
    ]);
    const why = revisionUnavailable(original, !!returned, !!allocated);
    if (why) return adjustmentBlock(why);
    if (new Set(original.items.map(item => item.productId)).size !== original.items.length) return adjustmentBlock('A product appears on several lines of this older invoice. Use the regular return workflow.');
  }
  const canDiscount = hasPermission(user.role, 'sales.discount');
  const [products, stock, customers, config, customerBalances, cashSession, businessConfig] = await Promise.all([
    database.collection('products').find({ active: true }, { projection: { _id: 0, id: 1, name: 1, sku: 1, barcode: 1, category: 1, type: 1, unitId: 1, retailPrice: 1, wholesalePrice: 1, trackStock: 1, ...(canDiscount ? { cost: 1 } : {}) }, sort: { name: 1 }, limit: 400 }).toArray(),
    database.collection('stock_balances').find({ locationId: 'aquarium-shop' }, { projection: { _id: 0, productId: 1, onHand: 1, reserved: 1, offlineAllocated: 1, ...(canDiscount ? { weightedAverageCost: 1 } : {}) } }).toArray(),
    database.collection('customers').find({ active: true }, { projection: { _id: 0, id: 1, name: 1, phone: 1, companyName: 1, type: 1, creditLimit: 1 }, sort: { name: 1 }, limit: 5000 }).toArray(),
    database.collection<{ _id: string; units: Array<{ id: string; name: string; precision: number }> }>('catalog_config').findOne({ _id: 'main' }, { projection: { units: 1 } }),
    database.collection('customer_balances').find({}, { projection: { _id: 0, customerId: 1, advance: 1 } }).toArray(),
    database.collection<{ id: string; registerName: string; status: string }>('cash_sessions').findOne({ cashierUserId: user.id, divisionId: 'aquarium-shop', locationId: 'aquarium-shop', status: 'open' }, { projection: { _id: 0, id: 1, registerName: 1, status: 1 } }),
    canDiscount ? database.collection<{ _id: string; settings?: unknown }>('business_config').findOne({ _id: 'main' }, { projection: { settings: 1 } }) : null
  ]);
  if (original?.payments.some(row => row.method === 'cash') && !cashSession) return adjustmentBlock('Open your Shop cash drawer on the registered browser to record the actual cash refund.');
  if (original) {
    const missingIds = original.items.map(item => item.productId).filter(id => !products.some(product => product.id === id));
    if (missingIds.length) {
      const remaining = await database.collection('products').find({ id: { $in: missingIds }, active: true }, { projection: { _id: 0, id: 1, name: 1, sku: 1, barcode: 1, category: 1, type: 1, unitId: 1, retailPrice: 1, wholesalePrice: 1, trackStock: 1, ...(canDiscount ? { cost: 1 } : {}) } }).toArray();
      if (remaining.length !== missingIds.length) return adjustmentBlock('An original product is no longer active. Use the regular return workflow.');
      products.push(...remaining);
    }
    if (original.customerId && !customers.some(row => row.id === original.customerId)) {
      const customer = await database.collection('customers').findOne({ id: original.customerId, active: true }, { projection: { _id: 0, id: 1, name: 1, phone: 1, companyName: 1, type: 1, creditLimit: 1 } });
      if (!customer) return adjustmentBlock('The original customer account is no longer active.');
      customers.push(customer);
    }
  }
  const stockByProduct = new Map(stock.map(row => [String(row.productId), row]));
  const advanceByCustomer = new Map(customerBalances.map(row => [String(row.customerId), String(row.advance || '0.00')]));
  const units = config?.units || [];
  const safeProducts = products.map(product => {
    const balance = stockByProduct.get(String(product.id));
    const onHand = new Decimal(String(balance?.onHand || '0')), reserved = new Decimal(String(balance?.reserved || '0')), allocated = new Decimal(String(balance?.offlineAllocated || '0'));
    const priceFloor = product.trackStock ? balance?.weightedAverageCost : product.cost;
    return {
      ...(canDiscount && priceFloor != null ? { discountCost: String(priceFloor) } : {}),
      id: String(product.id), name: String(product.name), sku: String(product.sku), ...(product.barcode ? { barcode: String(product.barcode) } : {}),
      category: String(product.category || 'Uncategorized'), type: String(product.type), unitId: String(product.unitId),
      unitName: units.find(unit => unit.id === product.unitId)?.name || String(product.unitId),
      retailPrice: String(product.retailPrice), ...(product.wholesalePrice ? { wholesalePrice: String(product.wholesalePrice) } : {}),
      trackStock: Boolean(product.trackStock), available: Decimal.max(0, onHand.minus(reserved).minus(allocated)).toFixed(3)
    };
  });
  if (original?.customerId) {
    const restored = original.payments.filter(row => row.method === 'customer_advance').reduce((sum, row) => sum.plus(String(row.amount)), new Decimal(0));
    if (restored.gt(0)) advanceByCustomer.set(original.customerId, restored.plus(advanceByCustomer.get(original.customerId) || '0').toFixed(2));
  }
  const safeCustomers = customers.map(customer => ({ id: String(customer.id), name: String(customer.name), phone: String(customer.phone || ''), companyName: String(customer.companyName || ''), type: String(customer.type), creditLimit: String(customer.creditLimit || '0.00'), advance: advanceByCustomer.get(String(customer.id)) || '0.00' }));
  return <div className="dashboard-shell"><section className="dashboard-main dashboard-main-wide bw-compact-pos-page"><h1 className="bw-pos-sr-only">Point of sale</h1><PosWorkspace key={original?.id ?? 'new-sale'} adjustment={original ? adjustmentSeed(original, query?.returnTo) : undefined} products={safeProducts} customers={safeCustomers} units={units} role={user.role} cashSession={cashSession ? { id: cashSession.id, registerName: cashSession.registerName } : null} userId={user.id} canDiscount={canDiscount} discountLimit={businessConfig?.settings ? readBusinessSettings(businessConfig.settings).maxCashierDiscountPercent : defaultBusinessSettings.maxCashierDiscountPercent} canCredit={hasPermission(user.role, 'sales.credit')}/></section></div>;
}