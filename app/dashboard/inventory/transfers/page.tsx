import Link from 'next/link';
import { ChevronLeft, ArrowLeftRight } from 'lucide-react';
import { requireUser } from '@/lib/auth/current-user';
import { hasPermission } from '@/lib/auth/permissions';
import Decimal from 'decimal.js';
import { TransferWorkspace, type TransferRow } from '../transfer-workspace';

export const dynamic = 'force-dynamic';
const divisionNames: Record<string, string> = { 'aquarium-shop': 'Aquarium Shop', 'fish-farm': 'Fish Farm', 'aquarium-service': 'Aquarium Service' };
const text = (value: unknown) => value && typeof value === 'object' && 'toString' in value ? String(value) : String(value ?? '0.00');

export default async function InventoryTransfersPage() {
  const { user, database } = await requireUser();
  if (!hasPermission(user.role, 'inventory.transfer')) return <main className="offline-page"><h1>Access denied</h1><p>Your role cannot transfer stock.</p><Link href="/dashboard">Back to overview</Link></main>;
  const [products, locations, balances, config, transfers] = await Promise.all([
    database.collection('products').find({ active: true, trackStock: true }, { projection: { _id: 0, id: 1, name: 1, sku: 1, unitId: 1 }, sort: { name: 1 }, limit: 1000 }).toArray(),
    database.collection('inventory_locations').find({ active: true }, { projection: { _id: 0, id: 1, name: 1, divisionIds: 1 }, sort: { name: 1 } }).toArray(),
    database.collection('stock_balances').find({}, { projection: { _id: 0, productId: 1, locationId: 1, onHand: 1, reserved: 1, offlineAllocated: 1 } }).toArray(),
    database.collection<{ _id: string; units: Array<{ id: string; name: string; precision: number }> }>('catalog_config').findOne({ _id: 'main' }, { projection: { units: 1 } }),
    database.collection('inventory_transfers').find({}, { projection: { _id: 0, id: 1, transferNumber: 1, divisionId: 1, sourceLocationName: 1, destinationLocationName: 1, productName: 1, sku: 1, quantity: 1, unitId: 1, totalCost: 1, status: 1, occurredAt: 1, createdAt: 1 }, sort: { occurredAt: -1, createdAt: -1 }, limit: 100 }).toArray()
  ]);
  const safeProducts = products.map(row => {
    const unit = config?.units.find(item => item.id === row.unitId);
    return { id: String(row.id), name: String(row.name), sku: String(row.sku), unitId: String(row.unitId), unitName: unit?.name || String(row.unitId), precision: unit?.precision ?? 3 };
  });
  const safeLocations = locations.map(row => ({ id: String(row.id), name: String(row.name), divisionIds: Array.isArray(row.divisionIds) ? row.divisionIds.map(String) : [] }));
  const availableStock: Record<string, string> = {};
  for (const row of balances) availableStock[`${String(row.productId)}|${String(row.locationId)}`] = Decimal.max(0, new Decimal(text(row.onHand)).minus(text(row.reserved)).minus(text(row.offlineAllocated))).toFixed(3);
  const serverRows: TransferRow[] = transfers.map(row => ({
    id: String(row.id), transferNumber: String(row.transferNumber), division: divisionNames[String(row.divisionId)] || String(row.divisionId),
    sourceLocationName: String(row.sourceLocationName), destinationLocationName: String(row.destinationLocationName),
    productName: String(row.productName), sku: String(row.sku), quantity: text(row.quantity), unitName: config?.units.find(unit => unit.id === row.unitId)?.name || String(row.unitId),
    totalCost: text(row.totalCost), occurredAt: row.occurredAt ? new Date(String(row.occurredAt)).toISOString() : '', status: String(row.status || 'completed')
  }));
  return <main className="dashboard-shell"><aside className="dashboard-side"><Link className="brand" href="/dashboard"><span className="brand-mark">BW</span><span><b>Blue Water</b><small>AQUARIUM</small></span></Link><p className="side-label">WORKSPACE</p><nav><Link className="side-link" href="/dashboard">Overview</Link><Link className="side-link" href="/dashboard/pos">Shop POS</Link><Link className="side-link" href="/dashboard/sales">Sales history</Link><Link className="side-link active" href="/dashboard/inventory">Inventory</Link><Link className="side-link" href="/dashboard/inventory/transfers">Stock transfers</Link><Link className="side-link" href="/dashboard/products">Products</Link><Link className="side-link" href="/dashboard/purchases">Purchases</Link></nav><span className="side-spacer"/><p className="side-label">LKR · ASIA/COLOMBO</p></aside><section className="dashboard-main"><div className="page-back"><Link href="/dashboard/inventory"><ChevronLeft size={15}/> Inventory</Link></div><header className="dashboard-top"><div><p className="eyebrow">INVENTORY MOVEMENT</p><h1>Stock transfers</h1></div><span className="user-chip">{user.name}</span></header><div className="module-intro"><div className="module-icon"><ArrowLeftRight size={20}/></div><div><p className="eyebrow">SAME-DIVISION LOCATION TRANSFER</p><h2>Move inventory</h2><p>Transfers preserve total inventory value and use the source location&apos;s weighted-average cost.</p></div></div><TransferWorkspace products={safeProducts} locations={safeLocations} availableStock={availableStock} userId={user.id} role={user.role} serverRows={serverRows}/></section></main>;
}
