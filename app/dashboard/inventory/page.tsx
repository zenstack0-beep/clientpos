import responsive from './inventory-responsive.module.css';
import Link from 'next/link';
import { Boxes } from 'lucide-react';
import Decimal from 'decimal.js';
import { requireUser } from '@/lib/auth/current-user';
import { hasPermission } from '@/lib/auth/permissions';
import { inventoryHistoryFilter, inventoryHistoryProjection } from '@/modules/inventory/history';

import { pagination } from '@/lib/pagination';
import { ListPagination } from '../list-pagination';
import { DashboardMetricCards } from '../overview/dashboard-metric-cards';

export const dynamic = 'force-dynamic';

const divisionScope: Record<string, string[]> = {
  owner: ['aquarium-shop', 'fish-farm', 'aquarium-service'],
  manager: ['aquarium-shop', 'fish-farm', 'aquarium-service'],
  cashier: ['aquarium-shop'],
  farm_operator: ['fish-farm'],
  service_technician: ['aquarium-service']
};

export default async function InventoryPage({ searchParams }: { searchParams: Promise<{ locationId?: string; status?: string; q?: string; divisionId?: string; from?: string; to?: string; page?: string; movementPage?: string }> }) {
  const { user, database } = await requireUser();
  if (!hasPermission(user.role, 'inventory.read')) return <section className="offline-page"><h1>Access denied</h1><p>Your role cannot view inventory.</p><Link href="/dashboard">Back to overview</Link></section>;
  const scope = divisionScope[user.role] || [];
  const fullAccess = user.role === 'owner' || user.role === 'manager';
  const params = await searchParams;
  const selectedDivision = scope.includes(params.divisionId || '') ? params.divisionId : undefined;
  const allLocations = await database.collection('inventory_locations').find({ active: true, divisionIds: { $in: selectedDivision ? [selectedDivision] : scope } }, { projection: { _id: 0, id: 1, name: 1, divisionIds: 1 }, sort: { name: 1 } }).toArray();
  const visibleLocations = fullAccess ? allLocations : allLocations.filter(row => Array.isArray(row.divisionIds) && row.divisionIds.length === 1 && scope.includes(String(row.divisionIds[0])));
  const selectedLocation = visibleLocations.find(row => row.id === params.locationId);
  const locationIds = selectedLocation ? [String(selectedLocation.id)] : visibleLocations.map(row => String(row.id));
  const showCost = hasPermission(user.role, 'accounting.read');
  const movementRecords = database.collection('inventory_movements');
  const movementFilter = inventoryHistoryFilter(locationIds);
  const movementPaging = pagination(params.movementPage, await movementRecords.countDocuments(movementFilter));
  const [balances, config, movementRows] = await Promise.all([
    database.collection('stock_balances').find({ locationId: { $in: locationIds } }, { projection: { _id: 0, productId: 1, locationId: 1, onHand: 1, reserved: 1, offlineAllocated: 1, weightedAverageCost: 1, stockValue: 1, revision: 1 } }).toArray(),
    database.collection<{ _id: string; units: Array<{ id: string; name: string }> }>('catalog_config').findOne({ _id: 'main' }, { projection: { units: 1 } }),
    movementRecords.find(movementFilter, {
      projection: inventoryHistoryProjection(showCost),
      sort: { occurredAt: -1, createdAt: -1, _id: -1 }, skip: movementPaging.offset, limit: movementPaging.pageSize
    }).toArray()
  ]);
  const balancesByProduct = new Map<string, typeof balances>();
  for (const balance of balances) {
    const id = String(balance.productId), entries = balancesByProduct.get(id) || [];
    entries.push(balance); balancesByProduct.set(id, entries);
  }
  const archivedStockIds = [...balancesByProduct].filter(([, entries]) => entries.some(entry =>
    !new Decimal(String(entry.onHand ?? '0')).isZero() || !new Decimal(String(entry.stockValue ?? '0')).isZero()
  )).map(([id]) => id);
  // The POS remains active-only. Inventory includes inactive products that
  // still have stock or value in the viewer's selected location scope.
  const products = await database.collection('products').find({
    $or: [{ active: true }, { id: { $in: archivedStockIds } }]
  }, { projection: { _id: 0, id: 1, name: 1, sku: 1, category: 1, unitId: 1, minimumStock: 1, trackStock: 1, active: 1 }, sort: { name: 1, _id: 1 } }).toArray();
  const locationNames = new Map(visibleLocations.map(location => [String(location.id), String(location.name)]));
  const quantityText = (value: Decimal) => value.toFixed(3).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
  const rows = products.filter(product => product.trackStock === true || balancesByProduct.has(String(product.id))).map(product => {
    const entries = balancesByProduct.get(String(product.id)) || [];
    const breakdown = entries.map(entry => {
      const onHand = new Decimal(String(entry.onHand ?? '0'));
      const available = product.active !== true ? new Decimal(0) : Decimal.max(0, onHand.minus(String(entry.reserved ?? '0')).minus(String(entry.offlineAllocated ?? '0')));
      return { id: String(entry.locationId), name: locationNames.get(String(entry.locationId)) ?? 'Permitted location', onHand, available };
    }).filter(entry => !entry.onHand.isZero()).sort((a, b) => a.name.localeCompare(b.name));
    const onHand = breakdown.reduce((sum, row) => sum.plus(row.onHand), new Decimal(0));
    const available = breakdown.reduce((sum, row) => sum.plus(row.available), new Decimal(0));
    const value = entries.reduce((sum, row) => sum.plus(String(row.stockValue || '0')), new Decimal(0));
    const minimum = new Decimal(String(product.minimumStock || '0'));
    const archived = product.active !== true;
    const low = !archived && minimum.gt(0) && available.lte(minimum);
    return { id: String(product.id), name: String(product.name), sku: String(product.sku), category: String(product.category ?? 'Uncategorized'), unit: config?.units.find(unit => unit.id === product.unitId)?.name || String(product.unitId), onHand, available, breakdown, value, archived, low };
  });
  const totalValue = rows.reduce((sum, row) => sum.plus(row.value), new Decimal(0));
  const lowCount = rows.filter(row => row.low).length;
  const query = typeof params.q === 'string' ? params.q.trim().slice(0, 100) : '';
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const status = ['in','low','out'].includes(params.status || '') ? params.status : '';
  const filteredRows = rows.filter(row => {
    const searchable = `${row.name} ${row.sku} ${row.category}`.toLowerCase();
    return words.every(word => searchable.includes(word)) &&
      (status === 'in' ? row.available.gt(0) : status === 'low' ? row.low : status === 'out' ? row.available.lte(0) : selectedLocation ? !row.onHand.isZero() : true);
  });
  const stocked = filteredRows.filter(row => row.onHand.gt(0)).length;
  const stockedLocations = new Set(filteredRows.flatMap(row => row.breakdown.filter(location => location.onHand.gt(0)).map(location => location.id))).size;
  const paging = pagination(params.page, filteredRows.length);
  const stockPage = filteredRows.slice(paging.offset, paging.offset + paging.pageSize);
  const allLocationLabel = selectedLocation?.name || 'All permitted locations';
  const productNames = new Map(products.map(product => [String(product.id), String(product.name)]));
  const movementHistory = movementRows.map(movement => ({
    id: String(movement.id), kind: String(movement.kind),
    product: productNames.get(String(movement.productId)) || `Product ${String(movement.productId).slice(0, 8)}`,
    location: locationNames.get(String(movement.locationId)) || 'Permitted location',
    quantity: String(movement.quantityDelta), source: String(movement.reason || movement.sourceType || 'Inventory movement'),
    sourceId: String(movement.sourceId || '').slice(0, 8), occurredAt: movement.occurredAt instanceof Date ? movement.occurredAt : new Date(String(movement.occurredAt)),
    ...(showCost ? { unitCost: String(movement.unitCost || '0'), totalCost: String(movement.totalCost || '0') } : {})
  }));
  return <div className="dashboard-shell"><section className={`dashboard-main dashboard-main-wide inventory-compact-page ${responsive.stockPage}`}>
    <h1 className="bw-pos-sr-only">Inventory</h1>
    <section className="inventory-stock-workspace" data-inventory-layout="toolbar-v2" aria-label="Inventory stock">
      <form className="inventory-filter" method="get">
        {selectedDivision && <input type="hidden" name="divisionId" value={selectedDivision}/>}
        {params.from && <input type="hidden" name="from" value={params.from}/>}
        {params.to && <input type="hidden" name="to" value={params.to}/>}
        <div className="inventory-filter-fields"><label>Search stock<input type="search" name="q" defaultValue={query} placeholder="Item name, SKU or category" maxLength={100}/></label>
        <label>Location<select name="locationId" defaultValue={selectedLocation?.id || ''}><option value="">All permitted locations</option>{visibleLocations.map(location => <option value={String(location.id)} key={String(location.id)}>{String(location.name)}</option>)}</select></label>
        <label>Status<select name="status" defaultValue={status || ''}><option value="">All stock items</option><option value="in">Available</option><option value="low">Low stock</option><option value="out">None available</option></select></label></div>
        <div className="inventory-filter-actions"><button className="outline-button" type="submit">Filter stock</button><Link className="outline-button" href={selectedDivision ? `/dashboard/inventory?divisionId=${encodeURIComponent(selectedDivision)}` : '/dashboard/inventory'}>Clear filters</Link></div>
      </form>
      <DashboardMetricCards label="Stock summary" metrics={[
        { label: 'Items with stock', value: stocked, hint: 'Matching items' },
        { label: 'Locations with stock', value: stockedLocations, hint: 'For matching items' },
        { label: 'Low stock items', value: lowCount, hint: 'In selected location scope' },
        ...(showCost ? [{ label: 'Inventory value', value: `LKR ${totalValue.toFixed(2)}`, hint: 'In selected location scope' }] : [])
      ]}/>
      {(hasPermission(user.role, 'inventory.transfer') || hasPermission(user.role, 'inventory.adjust')) && <div className="inventory-compact-actions" role="group" aria-label="Stock actions">
        {hasPermission(user.role, 'inventory.transfer') && <Link className="outline-button" href="/dashboard/inventory/transfers">Move stock between locations</Link>}
        {hasPermission(user.role, 'inventory.adjust') && <Link className="outline-button" href="/dashboard/inventory/adjustments">Adjust or count stock</Link>}
      </div>}
      <div className="table-wrap inventory-stock-table" tabIndex={0} role="region" aria-label="Scrollable stock table"><table aria-label="Stock by location"><thead><tr><th>Product</th><th>SKU</th><th>Stock locations</th><th>On hand</th><th>Available</th>{showCost && <th>Value</th>}<th>Status</th></tr></thead>
        <tbody>{stockPage.map(row => <tr key={row.id}><td><b>{row.name}</b><small>{row.category} · {row.unit}</small></td><td>{row.sku}</td><td>
          {row.breakdown.length ? <ul className="inventory-location-list">{row.breakdown.map(place => <li key={place.id}><b>{place.name}</b><small>{quantityText(place.onHand)} on hand · {quantityText(place.available)} available</small></li>)}</ul> : <span>No stock in this view</span>}
        </td><td>{quantityText(row.onHand)}</td><td>{quantityText(row.available)}</td>{showCost && <td>LKR {row.value.toFixed(2)}</td>}<td>{row.archived ? <span className="stock-low">Archived · not for sale</span> : row.available.lte(0) ? <span className="stock-low">None available</span> : row.low ? <span className="stock-low">Low stock</span> : <span className="stock-ok">Available</span>}</td></tr>)}</tbody>
      </table>{filteredRows.length === 0 && <p className="table-empty">No items match these filters.</p>}</div>
      <ListPagination pathname="/dashboard/inventory" params={params} paging={paging} label="Stock balances"/>
    </section><section className="movement-history" id="stock-movements"><div className="movement-history-head"><div><p className="eyebrow">CLOUD-CONFIRMED STOCK LEDGER</p><h2>Stock movement history</h2></div><span>{allLocationLabel}</span></div><div className="table-wrap"><table><thead><tr><th>Date</th><th>Product</th><th>Location</th><th>Type / reference</th><th>Quantity</th>{showCost && <><th>Unit cost</th><th>Total cost</th></>}</tr></thead><tbody>{movementHistory.map(movement => <tr key={movement.id}><td>{Number.isNaN(movement.occurredAt.getTime()) ? 'Unknown' : movement.occurredAt.toLocaleString('en-LK', { timeZone: 'Asia/Colombo' })}</td><td>{movement.product}</td><td>{movement.location}</td><td><b>{movement.kind.replaceAll('-', ' ')}</b><small>{movement.source}{movement.sourceId ? ` · ${movement.sourceId}` : ''}</small></td><td className={movement.quantity.startsWith('-') ? 'movement-negative' : 'movement-positive'}>{movement.quantity}</td>{showCost && <><td>LKR {movement.unitCost}</td><td>LKR {movement.totalCost}</td></>}</tr>)}</tbody></table>{movementHistory.length === 0 && <p className="table-empty">No stock movements recorded for these locations.</p>}</div><ListPagination pathname="/dashboard/inventory" params={params} paging={movementPaging} pageKey="movementPage" anchor="stock-movements" label="Stock movements"/></section><p className="inventory-footnote"><Boxes size={14}/> Balances are projections from immutable receipts, issues, transfers, returns, and audited adjustments.</p></section></div>;
}
