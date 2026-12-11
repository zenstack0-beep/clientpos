'use client';

import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { Boxes, CloudUpload, Fish, LayoutDashboard, LogOut, RefreshCw, ShoppingCart, Users, Waves, Wallet, Wrench } from 'lucide-react';
import { AdjustmentWorkspace } from '@/app/dashboard/inventory/adjustment-workspace';
import { TransferWorkspace } from '@/app/dashboard/inventory/transfer-workspace';
import { CustomerForm } from '@/app/dashboard/customers/customer-form';
import { FarmWorkspace } from '@/app/dashboard/farm/farm-workspace';
import { PaymentForm } from '@/app/dashboard/payments/payment-form';
import { PosWorkspace } from '@/app/dashboard/pos/pos-workspace';
import { ProductForm } from '@/app/dashboard/products/product-form';
import { PurchaseForm } from '@/app/dashboard/purchases/purchase-form';
import { ServiceWorkspace } from '@/app/dashboard/service/service-workspace';
import { hasPermission } from '@/lib/auth/permissions';
import { decryptPayload } from '@/lib/offline/crypto';
import { getLocalDatabase, prepareUserSync, type CachedEntity, type PendingOperation } from '@/lib/offline/database';
import { retryPendingOperationsNow } from '@/lib/offline/outbox';
import { verifyOfflineProfile, type OfflineProfile } from '@/lib/offline/offline-auth';
import { syncPendingOperations } from '@/lib/offline/sync-client';
import { OutboxSync } from '@/app/dashboard/outbox-sync';

type DataRow = Record<string, unknown>;
type LocalEntity = CachedEntity & { data: DataRow };
type ProductRow = { id: string; name: string; sku: string; barcode?: string; category: string; type: string; unitId: string; unitName: string; retailPrice: string; wholesalePrice?: string; trackStock: boolean; available: string; latestCost: string; precision: number; pendingSync: boolean };
type CustomerRow = { id: string; name: string; companyName: string; type: string; creditLimit: string; balance: string; advance: string; phone: string };
type CachedWorkspace = {
  products: ProductRow[]; customers: CustomerRow[]; suppliers: Array<{ id: string; name: string; balance: string; advance: string }>;
  units: Array<{ id: string; name: string; precision: number }>; categories: string[];
  locations: Array<{ id: string; name: string; divisionIds: string[] }>;
  balances: Record<string, { onHand: string; available: string; unitCost: string }>;
  availableStock: Record<string, string>;
  tanks: DataRow[]; batches: DataRow[]; farmEvents: DataRow[]; tankEvents: DataRow[];
  serviceJobs: DataRow[]; serviceEvents: DataRow[]; serviceMaterials: DataRow[];
  pending: PendingOperation[]; lastSyncAt?: number;
};

const moduleMeta = {
  overview: { title: 'Offline overview', Icon: LayoutDashboard },
  sales: { title: 'Shop POS', Icon: ShoppingCart },
  catalogue: { title: 'Products', Icon: Boxes },
  customers: { title: 'Customers', Icon: Users },
  purchasing: { title: 'Purchasing', Icon: CloudUpload },
  inventory: { title: 'Inventory', Icon: Boxes },
  farm: { title: 'Fish farm', Icon: Fish },
  service: { title: 'Aquarium service', Icon: Wrench },
  payments: { title: 'Payments', Icon: Wallet },
  sync: { title: 'Synchronization', Icon: RefreshCw }
} as const;
type ModuleKey = keyof typeof moduleMeta;

async function readEntities(userId: string, collection: string): Promise<LocalEntity[]> {
  const rows = await getLocalDatabase().scopedEntities.where('[userId+collection]').equals([userId, collection]).toArray();
  return Promise.all(rows.map(async entity => ({ ...entity, data: await decryptPayload<DataRow>(entity.encryptedData) })));
}

async function loadCachedWorkspace(profile: OfflineProfile): Promise<CachedWorkspace> {
  await prepareUserSync(profile.id, profile.role);
  const collections = ['products', 'customers', 'customer_balances', 'supplier_balances', 'suppliers', 'catalog_config', 'inventory_locations', 'stock_balances', 'farm_tanks', 'fish_batches', 'farm_events', 'farm_tank_events', 'service_jobs', 'service_job_events', 'service_material_issues'];
  const rows = await Promise.all(collections.map(collection => readEntities(profile.id, collection)));
  const byCollection = new Map(collections.map((collection, index) => [collection, rows[index]]));
  const catalog = byCollection.get('catalog_config')?.find(row => row.id === 'main')?.data || {};
  const units = (Array.isArray(catalog.units) ? catalog.units : []).filter((row): row is DataRow => !!row && typeof row === 'object').map(row => ({ id: String(row.id || ''), name: String(row.name || row.id || 'Unit'), precision: Number(row.precision || 3) }));
  const inactiveCategories = new Set((Array.isArray(catalog.inactiveCategories) ? catalog.inactiveCategories : []).map(String));
  const categories = (Array.isArray(catalog.categories) ? catalog.categories : []).map(String).filter((value: string) => value.trim() && !inactiveCategories.has(value));
  const unitMap = new Map(units.map(unit => [unit.id, unit]));
  const cachedBalances = byCollection.get('stock_balances') || [];
  const balances: CachedWorkspace['balances'] = {}, availableStock: CachedWorkspace['availableStock'] = {};
  for (const row of cachedBalances) {
    const productId = String(row.data.productId || ''), locationId = String(row.data.locationId || '');
    if (!productId || !locationId) continue;
    const onHand = String(row.data.onHand || '0'), reserved = String(row.data.reserved || '0'), allocated = String(row.data.offlineAllocated || '0');
    const available = Math.max(0, Number(onHand) - Number(reserved) - Number(allocated)).toFixed(3);
    balances[`${productId}|${locationId}`] = { onHand, available, unitCost: String(row.data.weightedAverageCost || '0.00') };
    availableStock[`${productId}|${locationId}`] = available;
  }
  const products = (byCollection.get('products') || []).filter(row => row.data.active !== false).map(({ data, serverRevision }) => {
    const unitId = String(data.unitId || ''), unit = unitMap.get(unitId);
    const shopBalance = balances[`${String(data.id)}|aquarium-shop`];
    return {
      id: String(data.id || ''), name: String(data.name || ''), sku: String(data.sku || ''), ...(data.barcode ? { barcode: String(data.barcode) } : {}),
      category: String(data.category || 'Uncategorized'), type: String(data.type || 'equipment'), unitId, unitName: unit?.name || unitId || 'unit',
      retailPrice: String(data.retailPrice || '0.00'), ...(data.wholesalePrice ? { wholesalePrice: String(data.wholesalePrice) } : {}),
      trackStock: data.trackStock !== false, available: shopBalance?.available || '0.000', latestCost: String(data.cost || '0.00'), precision: unit?.precision || 3, pendingSync: serverRevision === 0
    };
  }).filter(product => product.id && product.name).sort((left, right) => left.name.localeCompare(right.name));
  const customerBalanceMap = new Map((byCollection.get('customer_balances') || []).map(row => [String(row.data.customerId || ''), { balance: String(row.data.balance || '0.00'), advance: String(row.data.advance || '0.00') }]));
  const customers = (byCollection.get('customers') || []).filter(row => row.data.active !== false).map(({ data }) => ({
    id: String(data.id || ''), name: String(data.name || ''), companyName: String(data.companyName || ''), type: String(data.type || 'retail'),
    creditLimit: String(data.creditLimit || '0.00'), balance: customerBalanceMap.get(String(data.id || ''))?.balance || '0.00', advance: customerBalanceMap.get(String(data.id || ''))?.advance || '0.00', phone: String(data.phone || '')
  })).filter(customer => customer.id && customer.name).sort((left, right) => left.name.localeCompare(right.name));
  const supplierBalanceMap = new Map((byCollection.get('supplier_balances') || []).map(row => [String(row.data.supplierId || ''), { balance: String(row.data.balance || '0.00'), advance: String(row.data.advance || '0.00') }]));
  const suppliers = (byCollection.get('suppliers') || []).filter(row => row.data.active !== false).map(({ data }) => ({ id: String(data.id || ''), name: String(data.name || ''), balance: supplierBalanceMap.get(String(data.id || ''))?.balance || '0.00', advance: supplierBalanceMap.get(String(data.id || ''))?.advance || '0.00' })).filter(supplier => supplier.id && supplier.name);
  const locations = (byCollection.get('inventory_locations') || []).filter(row => row.data.active !== false).map(({ data }) => ({ id: String(data.id || ''), name: String(data.name || ''), divisionIds: Array.isArray(data.divisionIds) ? data.divisionIds.map(String) : [] })).filter(location => location.id);
  const database = getLocalDatabase();
  const [pending, lastSync] = await Promise.all([
    database.outbox.where('createdByUserId').equals(profile.id).toArray(),
    database.metadata.get(`sync:${profile.id}:pull-cursor`)
  ]);
  const isActive = (data: DataRow) => data.status !== 'inactive' && data.deleted !== true;
  return {
    products, customers, suppliers, units, categories,
    locations, balances, availableStock,
    tanks: (byCollection.get('farm_tanks') || []).map(row => row.data).filter(isActive),
    batches: (byCollection.get('fish_batches') || []).map(row => row.data).filter(isActive),
    farmEvents: (byCollection.get('farm_events') || []).map(row => row.data).filter(isActive),
    tankEvents: (byCollection.get('farm_tank_events') || []).map(row => row.data).filter(isActive),
    serviceJobs: (byCollection.get('service_jobs') || []).map(row => row.data).filter(isActive),
    serviceEvents: (byCollection.get('service_job_events') || []).map(row => row.data).filter(isActive),
    serviceMaterials: (byCollection.get('service_material_issues') || []).map(row => row.data).filter(isActive),
    pending: pending.sort((left, right) => left.createdAt - right.createdAt), lastSyncAt: lastSync?.updatedAt
  };
}

export function OfflineWorkspace() {
  const [profile, setProfile] = useState<OfflineProfile | null>(null), [workspace, setWorkspace] = useState<CachedWorkspace | null>(null);
  const [module, setModule] = useState<ModuleKey>('overview'), [online, setOnline] = useState(true), [busy, setBusy] = useState(false);
  const [error, setError] = useState(''), [username, setUsername] = useState(''), [password, setPassword] = useState('');
  const refresh = useCallback(async () => {
    if (!profile) return;
    try { setWorkspace(await loadCachedWorkspace(profile)); } catch { setError('This browser could not open its saved workspace. Sign in online once, then retry.'); }
  }, [profile]);

  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    update(); window.addEventListener('online', update); window.addEventListener('offline', update);
    return () => { window.removeEventListener('online', update); window.removeEventListener('offline', update); };
  }, []);
  useEffect(() => {
    if (!profile) return;
    window.addEventListener('bw-local-data-updated', refresh);
    return () => window.removeEventListener('bw-local-data-updated', refresh);
  }, [profile, refresh]);

  async function unlock(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError('');
    try {
      const verified = await verifyOfflineProfile(username, password);
      if (!verified) throw new Error('Offline sign-in was not found for this browser. Sign in online once before using offline mode.');
      const cached = await loadCachedWorkspace(verified);
      setPassword(''); setWorkspace(cached); setProfile(verified);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Offline sign-in failed.'); }
    finally { setBusy(false); }
  }

  async function syncNow() {
    if (!profile || !navigator.onLine) return;
    setBusy(true); setError('');
    try { await retryPendingOperationsNow(profile.id); await syncPendingOperations(profile.id, profile.role); await refresh(); }
    catch { setError('Saved changes remain on this device. Sign in online again if your session has expired.'); }
    finally { setBusy(false); }
  }

  const nav = useMemo(() => {
    if (!profile) return [] as ModuleKey[];
    return (['overview', 'sales', 'catalogue', 'customers', 'purchasing', 'inventory', 'farm', 'service', 'payments', 'sync'] as ModuleKey[]).filter(key => {
      if (key === 'overview' || key === 'sync') return true;
      if (key === 'sales') return hasPermission(profile.role, 'sales.create');
      if (key === 'catalogue') return hasPermission(profile.role, 'products.manage');
      if (key === 'customers') return hasPermission(profile.role, 'customers.manage');
      if (key === 'purchasing') return hasPermission(profile.role, 'purchases.manage');
      if (key === 'inventory') return hasPermission(profile.role, 'inventory.read');
      if (key === 'farm') return hasPermission(profile.role, 'farm.manage');
      if (key === 'service') return hasPermission(profile.role, 'service.manage');
      return hasPermission(profile.role, 'customers.payment') || hasPermission(profile.role, 'suppliers.payment');
    });
  }, [profile]);

  if (!profile) return <main className="erp-offline-unlock"><section className="erp-offline-unlock-card"><Link className="erp-brand" href="/"><span className="brand-mark">BW</span><span><b>Blue Water</b><small>AQUARIUM ERP</small></span></Link><p className="eyebrow">LOCAL WORKSPACE</p><h1>Continue offline</h1><p>Use the account that previously signed in on this browser. Your local business records stay encrypted in this device profile.</p><form className="auth-form" onSubmit={unlock}><label>Username or email<input autoComplete="username" value={username} onChange={event => setUsername(event.target.value)} required autoFocus/></label><label>Password<input type="password" autoComplete="current-password" value={password} onChange={event => setPassword(event.target.value)} required/></label>{error && <p className="form-error" role="alert">{error}</p>}<button className="primary-link form-submit" disabled={busy}>{busy ? 'Opening workspace…' : 'Continue offline'}</button></form><Link className="auth-offline-link" href="/login">Return to online sign in</Link></section></main>;

  if (!workspace) return <main className="erp-offline-loading"><span className="brand-mark">BW</span><p>Opening encrypted workspace…</p></main>;

  const isPendingProduct = workspace.products.filter(product => product.pendingSync).length;
  const productForm = hasPermission(profile.role, 'products.manage') ? <ProductForm categories={workspace.categories} units={workspace.units} suppliers={workspace.suppliers} userId={profile.id}/> : null;
  const customerForm = hasPermission(profile.role, 'customers.manage') ? <CustomerForm userId={profile.id}/> : null;
  const paymentParties = (kind: 'customer' | 'supplier') => kind === 'customer' ? workspace.customers.map(customer => ({ id: customer.id, name: customer.name, balance: customer.balance })) : workspace.suppliers.map(supplier => ({ id: supplier.id, name: supplier.name, balance: supplier.balance }));
  const purchaseProducts = workspace.products.map(product => ({ id: product.id, name: product.name, sku: product.sku, unitId: product.unitId, unitName: product.unitName, latestCost: product.latestCost }));
  const adjustmentProducts = workspace.products.map(product => ({ id: product.id, name: product.name, sku: product.sku, unitId: product.unitId, unitName: product.unitName, precision: product.precision }));
  const serviceProducts = workspace.products.map(product => ({ id: product.id, name: product.name, sku: product.sku, unitId: product.unitId, unitName: product.unitName, unitCost: product.latestCost, precision: product.precision }));
  const lastSyncText = workspace.lastSyncAt ? new Date(workspace.lastSyncAt).toLocaleString('en-LK', { timeZone: 'Asia/Colombo', dateStyle: 'medium', timeStyle: 'short' }) : 'No cloud sync recorded on this device';

  return <main className="erp-app-shell erp-offline-app">
    <aside className="erp-sidebar"><Link className="erp-brand" href="/offline"><span className="brand-mark">BW</span><span><b>Blue Water</b><small>AQUARIUM ERP</small></span></Link><div className="erp-offline-nav"><p>OFFLINE WORKSPACE</p>{nav.map(key => { const { Icon, title } = moduleMeta[key]; return <button key={key} type="button" className={`erp-nav-link${module === key ? ' active' : ''}`} onClick={() => setModule(key)}><Icon size={16}/><span>{title}</span></button>; })}</div><div className="erp-sidebar-footer"><span className="erp-avatar">{profile.name.split(/\s+/).slice(0, 2).map(part => part[0]).join('').toUpperCase()}</span><span className="erp-user-details"><b>{profile.name}</b><small>{profile.role.replaceAll('_', ' ')}</small></span><button type="button" className="erp-offline-lock" onClick={() => { setProfile(null); setWorkspace(null); }} aria-label="Lock offline workspace"><LogOut size={15}/></button></div></aside>
    <section className="erp-main-column"><header className="erp-toolbar"><div className="erp-workspace-label"><b>Blue Water Aquarium</b><span>Offline workspace</span></div><div className="erp-toolbar-tools"><span className={`erp-connection${online ? '' : ' is-offline'}`}><i/>{online ? 'Online · changes sync automatically' : 'Offline · changes saved locally'}</span><span className="erp-toolbar-divider"/><span className="erp-timezone">LKR <i/> Asia/Colombo</span><Link className="erp-offline-online-link" href="/login">Online sign in</Link></div></header>
      <section className="erp-offline-content"><header className="erp-offline-page-head"><div><p className="eyebrow">LOCAL BUSINESS DATA</p><h1>{moduleMeta[module].title}</h1><p>Transactions saved here are encrypted and queued until this browser reconnects.</p></div><button type="button" className="outline-button" disabled={!online || busy} onClick={() => void syncNow()}><RefreshCw size={14}/>{busy ? 'Syncing…' : `Sync now · ${workspace.pending.length}`}</button></header>
        {module === 'overview' && <><div className="erp-offline-summary"><article><span>Products available</span><b>{workspace.products.length}</b><small>{isPendingProduct ? 'New catalogue items are queued for sync' : 'Cached from your last sync'}</small></article><article><span>Customers available</span><b>{workspace.customers.length}</b><small>Local directory records</small></article><article><span>Pending changes</span><b>{workspace.pending.length}</b><small>{online ? 'Will sync automatically' : 'Waiting for connection'}</small></article></div><section className="form-panel erp-offline-status"><div><p className="eyebrow">LAST CLOUD SYNC</p><b>{lastSyncText}</b></div><span className={online ? 'erp-entry-status-dot' : 'erp-entry-status-dot is-offline'}/></section><div className="erp-offline-shortcuts">{nav.filter(key => key !== 'overview' && key !== 'sync').map(key => { const { Icon, title } = moduleMeta[key]; return <button key={key} type="button" onClick={() => setModule(key)}><Icon size={16}/><span>{title}</span></button>; })}</div></>}
        {module === 'sales' && <PosWorkspace products={[]} customers={[]} units={workspace.units} role={profile.role} cashSession={null} userId={profile.id} canDiscount={hasPermission(profile.role, 'sales.discount')} canCredit={hasPermission(profile.role, 'sales.credit')}/>}
        {module === 'catalogue' && <>{productForm}<section className="form-panel erp-offline-record-list"><div className="form-panel-head"><div><h3>Cached catalogue</h3><p>Pending products are available to the offline point of sale.</p></div><span>{workspace.products.length} items</span></div><div className="table-wrap"><table><thead><tr><th>PRODUCT</th><th>SKU</th><th>CATEGORY</th><th>PRICE</th><th>STOCK</th></tr></thead><tbody>{workspace.products.map(product => <tr key={product.id}><td><b>{product.name}</b>{product.pendingSync && <small>Pending synchronization</small>}</td><td>{product.sku}</td><td>{product.category}</td><td>LKR {product.retailPrice}</td><td>{product.trackStock ? product.available : 'Non-stock'}</td></tr>)}</tbody></table></div></section></>}
        {module === 'customers' && <>{customerForm}<section className="form-panel erp-offline-record-list"><div className="form-panel-head"><div><h3>Cached customers</h3><p>Customer records are shared with the shop and service desk.</p></div><span>{workspace.customers.length} accounts</span></div><div className="table-wrap"><table><thead><tr><th>CUSTOMER</th><th>PHONE</th><th>TYPE</th><th>CREDIT LIMIT</th></tr></thead><tbody>{workspace.customers.map(customer => <tr key={customer.id}><td>{customer.name}</td><td>{customer.phone || '—'}</td><td>{customer.type}</td><td>LKR {customer.creditLimit}</td></tr>)}</tbody></table></div></section></>}
        {module === 'purchasing' && <PurchaseForm products={purchaseProducts} suppliers={workspace.suppliers} locations={workspace.locations} userId={profile.id}/>}
        {module === 'inventory' && <>{hasPermission(profile.role, 'inventory.adjust') && <AdjustmentWorkspace products={adjustmentProducts} locations={workspace.locations} balances={workspace.balances} userId={profile.id} role={profile.role} serverRows={[]}/>}{hasPermission(profile.role, 'inventory.transfer') && <TransferWorkspace products={adjustmentProducts} locations={workspace.locations} availableStock={workspace.availableStock} userId={profile.id} role={profile.role} serverRows={[]}/>}</>}
        {module === 'farm' && <FarmWorkspace initialTanks={workspace.tanks.map(row => ({ id: String(row.id || ''), name: String(row.name || ''), type: row.type === 'pond' ? 'pond' as const : 'tank' as const, capacityLitres: String(row.capacityLitres || '0'), currentFishCount: Number(row.currentFishCount || 0), status: row.status === 'maintenance' || row.status === 'inactive' ? row.status : 'active' as const, location: String(row.location || ''), notes: String(row.notes || ''), createdAt: String(row.createdAt || '') }))} initialBatches={workspace.batches.map(row => ({ id: String(row.id || ''), batchCode: String(row.batchCode || ''), species: String(row.species || ''), ...(row.tankId ? { tankId: String(row.tankId) } : {}), tankLabel: String(row.tankLabel || ''), producedQuantity: String(row.producedQuantity || '0'), remainingQuantity: String(row.remainingQuantity || '0'), costingStatus: String(row.costingStatus || 'unknown'), status: String(row.status || 'active'), occurredAt: String(row.occurredAt || '') }))} initialEvents={workspace.farmEvents.map(row => ({ id: String(row.id || ''), type: String(row.type || ''), batchId: String(row.batchId || ''), ...(row.tankId ? { tankId: String(row.tankId) } : {}), quantity: String(row.quantity || '0'), ...(row.reason ? { reason: String(row.reason) } : {}), notes: String(row.notes || ''), occurredAt: String(row.occurredAt || '') }))} initialTankEvents={workspace.tankEvents.map(row => ({ id: String(row.id || ''), tankId: String(row.tankId || ''), type: String(row.type || ''), ...(row.tankName ? { tankName: String(row.tankName) } : {}), ...(row.tankType ? { tankType: String(row.tankType) } : {}), ...(row.capacityLitres ? { capacityLitres: String(row.capacityLitres) } : {}), ...(row.status ? { status: String(row.status) } : {}), ...(row.location ? { location: String(row.location) } : {}), notes: String(row.notes || ''), occurredAt: String(row.occurredAt || '') }))} userId={profile.id}/>}
        {module === 'service' && <ServiceWorkspace initialJobs={workspace.serviceJobs as never[]} initialEvents={workspace.serviceEvents as never[]} initialMaterials={workspace.serviceMaterials as never[]} materialProducts={serviceProducts as never[]} customers={workspace.customers.map(customer => ({ id: customer.id, name: customer.name, phone: customer.phone })) as never[]} technicians={[]} locations={[]} userId={profile.id} userName={profile.name} role={profile.role} canViewCosts={hasPermission(profile.role, 'accounting.read')}/>}
        {module === 'payments' && <>{hasPermission(profile.role, 'customers.payment') && <PaymentForm kind="customer" parties={paymentParties('customer')} userId={profile.id} canPay cashSession={null}/>}{hasPermission(profile.role, 'suppliers.payment') && <PaymentForm kind="supplier" parties={paymentParties('supplier')} userId={profile.id} canPay cashSession={null}/>}</>}
        {module === 'sync' && <section className="form-panel erp-sync-queue"><div className="form-panel-head"><div><h3>Pending synchronization</h3><p>Every item stays on this device until the server acknowledges it.</p></div><button type="button" className="outline-button" disabled={!online || busy} onClick={() => void syncNow()}><RefreshCw size={14}/>{busy ? 'Syncing…' : 'Retry now'}</button></div>{error && <p className="form-error" role="alert">{error}</p>}{workspace.pending.length ? <div className="table-wrap"><table><thead><tr><th>RECORD</th><th>STATUS</th><th>CREATED</th><th>DETAIL</th></tr></thead><tbody>{workspace.pending.map(operation => <tr key={operation.operationId}><td>{operation.kind}</td><td><span className={`erp-sync-pill status-${operation.status}`}>{operation.status === 'pending' ? 'Pending synchronization' : operation.status}</span></td><td>{new Date(operation.createdAt).toLocaleString('en-LK', { timeZone: 'Asia/Colombo' })}</td><td>{operation.lastError || (operation.status === 'pending' ? 'Waiting to sync' : 'Review required')}</td></tr>)}</tbody></table></div> : <div className="empty-state"><h3>Everything is synchronized</h3><p>New offline changes will appear here and upload automatically after the connection returns.</p></div>}</section>}
      </section>
      <footer className="erp-offline-footer"><span>Offline mode stores changes on this device.</span><span>Server permissions, stock and accounting rules apply when synchronization completes.</span></footer>
    </section>
    <OutboxSync userId={profile.id} role={profile.role}/>
  </main>;
}
