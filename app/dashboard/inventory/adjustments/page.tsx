import Link from 'next/link';
import { ChevronLeft, ClipboardCheck } from 'lucide-react';
import Decimal from 'decimal.js';
import { requireUser } from '@/lib/auth/current-user';
import { hasPermission } from '@/lib/auth/permissions';
import { AdjustmentWorkspace, type AdjustmentRow } from '../adjustment-workspace';

export const dynamic = 'force-dynamic';
const divisionNames: Record<string, string> = { 'aquarium-shop': 'Aquarium Shop', 'fish-farm': 'Fish Farm', 'aquarium-service': 'Aquarium Service' };
const text = (value: unknown) => value && typeof value === 'object' && 'toString' in value ? String(value) : String(value ?? '0');

export default async function InventoryAdjustmentsPage() {
  const { user, database } = await requireUser();
  if (!hasPermission(user.role, 'inventory.adjust')) return <main className="offline-page"><h1>Access denied</h1><p>Your role cannot adjust inventory.</p><Link href="/dashboard">Back to overview</Link></main>;
  const [products, locations, balances, config, adjustments] = await Promise.all([
    database.collection('products').find({ active: true, trackStock: true }, { projection: { _id: 0, id: 1, name: 1, sku: 1, unitId: 1 }, sort: { name: 1 }, limit: 1000 }).toArray(),
    database.collection('inventory_locations').find({ active: true }, { projection: { _id: 0, id: 1, name: 1, divisionIds: 1 }, sort: { name: 1 } }).toArray(),
    database.collection('stock_balances').find({}, { projection: { _id: 0, productId: 1, locationId: 1, onHand: 1, reserved: 1, offlineAllocated: 1, weightedAverageCost: 1 } }).toArray(),
    database.collection<{ _id: string; units: Array<{ id: string; name: string; precision: number }> }>('catalog_config').findOne({ _id: 'main' }, { projection: { units: 1 } }),
    database.collection('inventory_adjustments').find({}, { projection: { _id: 0, id: 1, adjustmentNumber: 1, divisionId: 1, locationName: 1, productName: 1, sku: 1, quantityDelta: 1, unitId: 1, totalCost: 1, reason: 1, status: 1, occurredAt: 1 }, sort: { occurredAt: -1, createdAt: -1 }, limit: 100 }).toArray()
  ]);
  const safeProducts = products.map(row => {
    const unit = config?.units.find(item => item.id === row.unitId);
    return { id: String(row.id), name: String(row.name), sku: String(row.sku), unitId: String(row.unitId), unitName: unit?.name || String(row.unitId), precision: unit?.precision ?? 3 };
  });
  const safeLocations = locations.map(row => ({ id: String(row.id), name: String(row.name), divisionIds: Array.isArray(row.divisionIds) ? row.divisionIds.map(String) : [] }));
  const stockByProductLocation: Record<string, { onHand: string; available: string; unitCost: string }> = {};
  for (const row of balances) {
    const onHand = new Decimal(text(row.onHand));
    stockByProductLocation[`${String(row.productId)}|${String(row.locationId)}`] = {
      onHand: onHand.toFixed(3),
      available: Decimal.max(0, onHand.minus(text(row.reserved)).minus(text(row.offlineAllocated))).toFixed(3),
      unitCost: new Decimal(text(row.weightedAverageCost)).toFixed(2)
    };
  }
  const serverRows: AdjustmentRow[] = adjustments.map(row => ({
    id: String(row.id), adjustmentNumber: String(row.adjustmentNumber), division: divisionNames[String(row.divisionId)] || String(row.divisionId),
    locationName: String(row.locationName), productName: String(row.productName), sku: String(row.sku),
    quantityDelta: text(row.quantityDelta), unitName: config?.units.find(unit => unit.id === row.unitId)?.name || String(row.unitId),
    totalCost: text(row.totalCost), reason: String(row.reason), occurredAt: row.occurredAt ? new Date(String(row.occurredAt)).toISOString() : '', status: String(row.status || 'completed')
  }));
  return <main className="dashboard-shell"><aside className="dashboard-side"><Link className="brand" href="/dashboard"><span className="brand-mark">BW</span><span><b>Blue Water</b><small>AQUARIUM</small></span></Link><p className="side-label">WORKSPACE</p><nav><Link className="side-link" href="/dashboard">Overview</Link><Link className="side-link" href="/dashboard/pos">Shop POS</Link><Link className="side-link" href="/dashboard/sales">Sales history</Link><Link className="side-link active" href="/dashboard/inventory">Inventory</Link><Link className="side-link" href="/dashboard/inventory/adjustments">Stock adjustments</Link><Link className="side-link" href="/dashboard/inventory/transfers">Stock transfers</Link><Link className="side-link" href="/dashboard/products">Products</Link><Link className="side-link" href="/dashboard/purchases">Purchases</Link></nav><span className="side-spacer"/><p className="side-label">LKR · ASIA/COLOMBO</p></aside><section className="dashboard-main"><div className="page-back"><Link href="/dashboard/inventory"><ChevronLeft size={15}/> Inventory</Link></div><header className="dashboard-top"><div><p className="eyebrow">INVENTORY CONTROL</p><h1>Stock adjustments</h1></div><span className="user-chip">{user.name}</span></header><div className="module-intro"><div className="module-icon"><ClipboardCheck size={20}/></div><div><p className="eyebrow">COUNT CORRECTION AND LOSS</p><h2>Reconcile stock</h2><p>Changes are recorded with a reason, stock movement, and accounting entry. Decreases cannot consume reserved or offline-allocated stock.</p></div></div><AdjustmentWorkspace products={safeProducts} locations={safeLocations} balances={stockByProductLocation} userId={user.id} role={user.role} serverRows={serverRows}/></section></main>;
}
