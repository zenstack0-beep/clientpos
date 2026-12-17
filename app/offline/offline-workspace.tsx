'use client';

import Decimal from 'decimal.js';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { Boxes, CloudUpload, Fish, LayoutDashboard, RefreshCw, Settings2, ShoppingCart, Users, Wallet, Waves, Wrench } from 'lucide-react';
import { CachedRecordPagination } from '@/app/dashboard/cached-record-pagination';
import { DashboardFrame } from '@/app/dashboard/dashboard-frame';
import { AdjustmentWorkspace } from '@/app/dashboard/inventory/adjustment-workspace';
import { TransferWorkspace } from '@/app/dashboard/inventory/transfer-workspace';
import { CustomerForm } from '@/app/dashboard/customers/customer-form';
import { FarmWorkspace } from '@/app/dashboard/farm/farm-workspace';
import { PaymentForm } from '@/app/dashboard/payments/payment-form';
import { PosWorkspace } from '@/app/dashboard/pos/pos-workspace';
import { legacyProductBrands, type ProductBrand } from '@/lib/catalog/product-brands';
import { defaultProductTypes, type ProductTypeOption } from '@/lib/catalog/product-types';
import { ProductForm } from '@/app/dashboard/products/product-form';
import { PurchaseForm } from '@/app/dashboard/purchases/purchase-form';
import { ServiceWorkspace } from '@/app/dashboard/service/service-workspace';
import { hasPermission } from '@/lib/auth/permissions';
import { decryptPayload } from '@/lib/offline/crypto';
import { getLocalDatabase, prepareUserSync, type CachedEntity, type PendingOperation } from '@/lib/offline/database';
import { retryPendingOperationsNow } from '@/lib/offline/outbox';
import { getActiveOfflineProfile, type OfflineProfile } from '@/lib/offline/offline-auth';
import { syncPendingOperations } from '@/lib/offline/sync-client';
import { BusinessSettingsWorkspace } from '@/app/dashboard/settings/settings-workspace';
import { defaultBusinessSettings, readBusinessSettings, type BusinessSettings } from '@/lib/settings/business-settings';
import { useRouter } from 'next/navigation';
import { OverviewDashboard } from '@/app/dashboard/overview/overview-dashboard';
import type { OverviewFactsOffline, OverviewSummary } from '@/modules/dashboard/types';

type DataRow = Record<string, unknown>;
type LocalEntity = CachedEntity & { data: DataRow };
type ProductRow = { id: string; name: string; sku: string; barcode?: string; category: string; type: string; unitId: string; unitName: string; retailPrice: string; wholesalePrice?: string; trackStock: boolean; minimumStock: number; available: string; latestCost: string; precision: number; pendingSync: boolean };
type CustomerRow = { id: string; name: string; companyName: string; type: string; creditLimit: string; balance: string; advance: string; phone: string };
type CachedWorkspace = {
  products: ProductRow[]; customers: CustomerRow[]; suppliers: Array<{ id: string; name: string; balance: string; advance: string }>;
  units: Array<{ id: string; name: string; precision: number }>; categories: string[]; productTypes: ProductTypeOption[]; brands: string[];
  locations: Array<{ id: string; name: string; divisionIds: string[] }>;
  balances: Record<string, { onHand: string; available: string; unitCost: string; value: string }>;
  availableStock: Record<string, string>;
  tanks: DataRow[]; batches: DataRow[]; farmEvents: DataRow[]; tankEvents: DataRow[];
  serviceJobs: DataRow[]; serviceEvents: DataRow[]; serviceMaterials: DataRow[];
  businessName: string; businessRevision: number; businessSettings: BusinessSettings;
  defaultLowStockLevel: number;
  pending: PendingOperation[]; lastSyncAt?: number; overviewSummary: OverviewSummary | null;
};

function subscribeConnection(onChange: () => void) {
  window.addEventListener('online', onChange);
  window.addEventListener('offline', onChange);
  return () => { window.removeEventListener('online', onChange); window.removeEventListener('offline', onChange); };
}
const getConnectionSnapshot = () => navigator.onLine;
const getServerConnectionSnapshot = () => true;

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
  sync: { title: 'Synchronization', Icon: RefreshCw },
  settings: { title: 'Business settings', Icon: Settings2 },
  unavailable: { title: 'Module unavailable offline', Icon: Waves }
} as const;
type ModuleKey = keyof typeof moduleMeta;

const offlineRouteModules: Record<string, ModuleKey> = {
  '/dashboard': 'overview', '/dashboard/pos': 'sales', '/dashboard/products': 'catalogue',
  '/dashboard/customers': 'customers', '/dashboard/purchases': 'purchasing', '/dashboard/inventory': 'inventory',
  '/dashboard/farm': 'farm', '/dashboard/service': 'service', '/dashboard/payments': 'payments', '/dashboard/sync': 'sync', '/dashboard/settings': 'settings'
};
function subscribeFallbackRoute(onChange: () => void) {
  window.addEventListener('popstate', onChange);
  return () => window.removeEventListener('popstate', onChange);
}
function getFallbackRoute() {
  const route = new URL(window.location.href).searchParams.get('from');
  return route?.startsWith('/dashboard') ? route : '/dashboard';
}
const getServerFallbackRoute = () => '/dashboard';

async function readEntities(userId: string, collection: string): Promise<LocalEntity[]> {
  const rows = await getLocalDatabase().scopedEntities.where('[userId+collection]').equals([userId, collection]).toArray();
  return Promise.all(rows.map(async entity => ({ ...entity, data: await decryptPayload<DataRow>(entity.encryptedData) })));
}

async function loadCachedWorkspace(profile: OfflineProfile): Promise<CachedWorkspace> {
  await prepareUserSync(profile.id, profile.role);
  const collections = ['products', 'customers', 'customer_balances', 'supplier_balances', 'suppliers', 'catalog_config', 'business_config', 'inventory_locations', 'stock_balances', 'farm_tanks', 'fish_batches', 'farm_events', 'farm_tank_events', 'service_jobs', 'service_job_events', 'service_material_issues'];
  const rows = await Promise.all(collections.map(collection => readEntities(profile.id, collection)));
  const byCollection = new Map(collections.map((collection, index) => [collection, rows[index]]));
  const catalog = byCollection.get('catalog_config')?.find(row => row.id === 'main')?.data || {};
  const business = byCollection.get('business_config')?.find(row => row.id === 'main')?.data || {};
  const units = (Array.isArray(catalog.units) ? catalog.units : []).filter((row): row is DataRow => !!row && typeof row === 'object').map(row => ({ id: String(row.id || ''), name: String(row.name || row.id || 'Unit'), precision: Number(row.precision || 3) }));
  const inactiveCategories = new Set((Array.isArray(catalog.inactiveCategories) ? catalog.inactiveCategories : []).map(String));
  const categories = (Array.isArray(catalog.categories) ? catalog.categories : []).map(String).filter((value: string) => value.trim() && !inactiveCategories.has(value));
  const productTypes = (Array.isArray(catalog.productTypes)
    ? catalog.productTypes.filter((row): row is ProductTypeOption => !!row && typeof row === 'object' && typeof row.id === 'string' && typeof row.label === 'string')
    : defaultProductTypes).filter(row => !row.inactive);
  const brands = (Array.isArray(catalog.productBrands)
    ? catalog.productBrands.filter((row): row is ProductBrand => !!row && typeof row === 'object' && typeof row.label === 'string')
    : legacyProductBrands((byCollection.get('products') || []).map(row => row.data.brand))).filter(row => !row.inactive).map(row => row.label);
  const unitMap = new Map(units.map(unit => [unit.id, unit]));
  const cachedBalances = byCollection.get('stock_balances') || [];
  const balances: CachedWorkspace['balances'] = {}, availableStock: CachedWorkspace['availableStock'] = {};
  for (const row of cachedBalances) {
    const productId = String(row.data.productId || ''), locationId = String(row.data.locationId || '');
    if (!productId || !locationId) continue;
    const onHand = String(row.data.onHand || '0'), reserved = String(row.data.reserved || '0'), allocated = String(row.data.offlineAllocated || '0');
    const available = Math.max(0, Number(onHand) - Number(reserved) - Number(allocated)).toFixed(3);
    balances[`${productId}|${locationId}`] = { onHand, available, unitCost: String(row.data.weightedAverageCost || '0.00'), value: String(row.data.stockValue || '0.00') };
    availableStock[`${productId}|${locationId}`] = available;
  }
  const products = (byCollection.get('products') || []).filter(row => row.data.active !== false).map(({ data, serverRevision }) => {
    const unitId = String(data.unitId || ''), unit = unitMap.get(unitId);
    const shopBalance = balances[`${String(data.id)}|aquarium-shop`];
    return {
      id: String(data.id || ''), name: String(data.name || ''), sku: String(data.sku || ''), ...(data.barcode ? { barcode: String(data.barcode) } : {}),
      category: String(data.category || 'Uncategorized'), type: String(data.type || 'equipment'), unitId, unitName: unit?.name || unitId || 'unit',
      retailPrice: String(data.retailPrice || '0.00'), ...(data.wholesalePrice ? { wholesalePrice: String(data.wholesalePrice) } : {}),
      trackStock: data.trackStock !== false, minimumStock: Number(data.minimumStock || 0), available: shopBalance?.available || '0.000', latestCost: String(data.cost || '0.00'), precision: unit?.precision || 3, pendingSync: serverRevision === 0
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
  let overviewSummary: OverviewSummary | null = null;
  const cachedOverview = await database.metadata.get(`dashboard-overview:${profile.id}`);
  if (cachedOverview?.value && typeof cachedOverview.value === 'object' && 'iv' in cachedOverview.value && 'ciphertext' in cachedOverview.value) {
    try {
      const envelope = await decryptPayload<{ role: string; summary: OverviewSummary }>(cachedOverview.value as { iv: string; ciphertext: string });
      if (envelope.role === profile.role && envelope.summary?.generatedAt) overviewSummary = envelope.summary;
    } catch { /* ignore an unavailable or invalid encrypted summary */ }
  }
  const isActive = (data: DataRow) => data.status !== 'inactive' && data.deleted !== true;
  return {
    products, customers, suppliers, units, categories, productTypes, brands,
    locations, balances, availableStock,
    tanks: (byCollection.get('farm_tanks') || []).map(row => row.data).filter(isActive),
    batches: (byCollection.get('fish_batches') || []).map(row => row.data).filter(isActive),
    farmEvents: (byCollection.get('farm_events') || []).map(row => row.data).filter(isActive),
    tankEvents: (byCollection.get('farm_tank_events') || []).map(row => row.data).filter(isActive),
    serviceJobs: (byCollection.get('service_jobs') || []).map(row => row.data).filter(isActive),
    serviceEvents: (byCollection.get('service_job_events') || []).map(row => row.data).filter(isActive),
    serviceMaterials: (byCollection.get('service_material_issues') || []).map(row => row.data).filter(isActive),
    businessName: String(business.name || 'Blue Water Aquarium'), businessRevision: Number(business.revision || 0),
    businessSettings: business.settings ? readBusinessSettings(business.settings) : defaultBusinessSettings,
    defaultLowStockLevel: business.settings ? readBusinessSettings(business.settings).defaultLowStockLevel : defaultBusinessSettings.defaultLowStockLevel,
    pending: pending.sort((left, right) => left.createdAt - right.createdAt), lastSyncAt: lastSync?.updatedAt, overviewSummary
  };
}

export function OfflineWorkspace() {
  const router = useRouter();
  const [profile, setProfile] = useState<OfflineProfile | null>(null), [workspace, setWorkspace] = useState<CachedWorkspace | null>(null);
  const fallbackRoute = useSyncExternalStore(subscribeFallbackRoute, getFallbackRoute, getServerFallbackRoute);
  const [moduleOverride, setModuleOverride] = useState<ModuleKey | null>(null), [selectedHrefOverride, setSelectedHrefOverride] = useState<string | null>(null), [busy, setBusy] = useState(false);
  const activeModule = moduleOverride || offlineRouteModules[fallbackRoute] || 'unavailable';
  const selectedHref = selectedHrefOverride || fallbackRoute;
  const online = useSyncExternalStore(subscribeConnection, getConnectionSnapshot, getServerConnectionSnapshot);
  const [error, setError] = useState('');
  const wasOnline = useRef<boolean | null>(null);
  const refresh = useCallback(async () => {
    if (!profile) return;
    try { setWorkspace(await loadCachedWorkspace(profile)); } catch { setError('This browser could not open its saved workspace. Reconnect and sign in again to refresh this device.'); }
  }, [profile]);
  const selectOfflineRoute = useCallback((href: string) => {
    setSelectedHrefOverride(href);
    setModuleOverride(offlineRouteModules[href] || 'unavailable');
    setError('');
  }, []);

  useEffect(() => {
    let mounted = true;
    void getActiveOfflineProfile().then(async saved => {
      if (!mounted || !saved) return;
      setProfile(saved);
      try { setWorkspace(await loadCachedWorkspace(saved)); }
      catch { if (mounted) setError('This browser could not open its saved workspace. Reconnect and sign in again to refresh this device.'); }
    }).catch(() => { if (mounted) setError('This browser could not open its saved workspace.'); });
    return () => { mounted = false; };
  }, []);
  useEffect(() => {
    const firstConnectionState = wasOnline.current === null;
    const cameFromDashboard = new URL(window.location.href).searchParams.has('from');
    if ((wasOnline.current === false && online) || (firstConnectionState && online && !cameFromDashboard)) router.replace('/dashboard');
    wasOnline.current = online;
  }, [online, router]);
  useEffect(() => {
    if (!profile) return;
    window.addEventListener('bw-local-data-updated', refresh);
    return () => window.removeEventListener('bw-local-data-updated', refresh);
  }, [profile, refresh]);

  async function syncNow() {
    if (!profile || !navigator.onLine) return;
    setBusy(true); setError('');
    try { await retryPendingOperationsNow(profile.id); await syncPendingOperations(profile.id, profile.role); await refresh(); }
    catch { setError('Saved changes remain on this device. Sign in again only if the server session has expired.'); }
    finally { setBusy(false); }
  }

  if (!profile) return <main className="erp-offline-loading"><span className="brand-mark">BW</span><p>{error || 'Preparing your workspace…'}</p><section className="erp-offline-first-use"><b>Automatic offline access</b><span>Sign in once while connected. This browser will then open your encrypted workspace automatically during connection loss. There is no separate offline password.</span><Link href="/login">Go to sign in</Link></section></main>;

  if (!workspace) return <main className="erp-offline-loading"><span className="brand-mark">BW</span><p>{error || 'Opening your encrypted workspace…'}</p>{error && <section className="erp-offline-first-use"><span>Your local cache could not be opened. Reconnect, then sign in normally to rebuild this device’s workspace.</span><Link href="/login">Go to sign in</Link></section>}</main>;

  const productForm = hasPermission(profile.role, 'products.manage') ? <ProductForm brands={workspace.brands} productTypes={workspace.productTypes} categories={workspace.categories} units={workspace.units} suppliers={workspace.suppliers} userId={profile.id} defaultLowStockLevel={workspace.defaultLowStockLevel}/> : null;
  const customerForm = hasPermission(profile.role, 'customers.manage') ? <CustomerForm userId={profile.id}/> : null;
  const paymentParties = (kind: 'customer' | 'supplier') => kind === 'customer' ? workspace.customers.map(customer => ({ id: customer.id, name: customer.name, balance: customer.balance })) : workspace.suppliers.map(supplier => ({ id: supplier.id, name: supplier.name, balance: supplier.balance }));
  const purchaseProducts = workspace.products.map(product => ({ id: product.id, name: product.name, sku: product.sku, unitId: product.unitId, unitName: product.unitName, latestCost: product.latestCost }));
  const adjustmentProducts = workspace.products.map(product => ({ id: product.id, name: product.name, sku: product.sku, unitId: product.unitId, unitName: product.unitName, unitCost: product.latestCost, precision: product.precision }));
  const serviceProducts = workspace.products.map(product => ({ id: product.id, name: product.name, sku: product.sku, unitId: product.unitId, unitName: product.unitName, unitCost: product.latestCost, precision: product.precision }));
  const availableStockByProduct = new Map<string, Decimal>();
  for (const [key, balance] of Object.entries(workspace.balances)) {
    const productId = key.split('|')[0];
    availableStockByProduct.set(productId, (availableStockByProduct.get(productId) || new Decimal(0)).plus(balance.available));
  }
  const trackedProducts = workspace.products.filter(product => product.trackStock);
  const offlineReferenceTime = workspace.overviewSummary ? new Date(workspace.overviewSummary.generatedAt).getTime() : workspace.lastSyncAt || 0;
  const offlineFacts: OverviewFactsOffline = {
    products: workspace.products.length, customers: workspace.customers.length, suppliers: workspace.suppliers.length,
    stockValue: hasPermission(profile.role, 'accounting.read') ? Object.values(workspace.balances).reduce((sum, balance) => sum.plus(balance.value), new Decimal(0)).toFixed(2) : null,
    lowStock: trackedProducts.filter(product => product.minimumStock > 0 && (availableStockByProduct.get(product.id) || new Decimal(0)).lte(product.minimumStock)).length,
    outOfStock: trackedProducts.filter(product => (availableStockByProduct.get(product.id) || new Decimal(0)).lte(0)).length,
    activeTanks: workspace.tanks.filter(tank => tank.status === 'active').length,
    liveFish: workspace.tanks.filter(tank => tank.status === 'active').reduce((sum, tank) => sum + Number(tank.currentFishCount || 0), 0),
    openJobs: workspace.serviceJobs.filter(job => !['completed', 'cancelled'].includes(String(job.status))).length,
    overdueJobs: workspace.serviceJobs.filter(job => !['completed', 'cancelled'].includes(String(job.status)) && job.scheduledAt && new Date(String(job.scheduledAt)).getTime() < offlineReferenceTime).length,
    pendingOperations: workspace.pending.filter(operation => operation.status === 'pending' || operation.status === 'syncing').length,
    conflictOperations: workspace.pending.filter(operation => operation.status === 'conflict' || operation.status === 'rejected').length,
    lastSyncAt: workspace.lastSyncAt || null
  };
  return <DashboardFrame user={profile} offlineMode selectedHref={selectedHref} onOfflineNavigate={selectOfflineRoute} business={{ name: workspace.businessName, settings: workspace.businessSettings }}>
      <section className="erp-offline-content">{activeModule !== 'overview' && <header className="erp-offline-page-head"><div><p className="eyebrow">BUSINESS WORKSPACE</p><h1>{moduleMeta[activeModule].title}</h1><p>{online ? 'Changes sync automatically while connected.' : 'Transactions are encrypted on this device and sync when connection returns.'}</p></div><div className="erp-offline-page-actions"><button type="button" className="outline-button" onClick={() => selectOfflineRoute('/dashboard/sync')}><RefreshCw size={14}/>Queue · {workspace.pending.length}</button><button type="button" className="outline-button" disabled={!online || busy} onClick={() => void syncNow()}><RefreshCw size={14}/>{busy ? 'Syncing…' : 'Sync now'}</button></div></header>}
        {activeModule === 'overview' && <OverviewDashboard initialSummary={workspace.overviewSummary} userId={profile.id} role={profile.role} currency={workspace.businessSettings.currencySymbol} offline offlineFacts={offlineFacts} onOfflineNavigate={selectOfflineRoute}/>}
        {activeModule === 'sales' && <PosWorkspace products={[]} customers={[]} units={workspace.units} role={profile.role} cashSession={null} userId={profile.id} canDiscount={hasPermission(profile.role, 'sales.discount')} discountLimit={workspace.businessSettings.maxCashierDiscountPercent} canCredit={hasPermission(profile.role, 'sales.credit')}/>}
        {activeModule === 'catalogue' && <>{productForm}<section className="form-panel erp-offline-record-list"><div className="form-panel-head"><div><h3>Cached catalogue</h3><p>Pending products are available to the offline point of sale.</p></div><span>{workspace.products.length} items</span></div><CachedRecordPagination rows={workspace.products} label="Cached catalogue">{pageRows => <div className="table-wrap"><table><thead><tr><th>PRODUCT</th><th>SKU</th><th>CATEGORY</th><th>PRICE</th><th>STOCK</th></tr></thead><tbody>{pageRows.map(product => <tr key={product.id}><td><b>{product.name}</b>{product.pendingSync && <small>Pending synchronization</small>}</td><td>{product.sku}</td><td>{product.category}</td><td>LKR {product.retailPrice}</td><td>{product.trackStock ? product.available : 'Non-stock'}</td></tr>)}</tbody></table></div>}</CachedRecordPagination></section></>}
        {activeModule === 'customers' && <>{customerForm}<section className="form-panel erp-offline-record-list"><div className="form-panel-head"><div><h3>Cached customers</h3><p>Customer records are shared with the shop and service desk.</p></div><span>{workspace.customers.length} accounts</span></div><CachedRecordPagination rows={workspace.customers} label="Cached customers">{pageRows => <div className="table-wrap"><table><thead><tr><th>CUSTOMER</th><th>PHONE</th><th>TYPE</th><th>CREDIT LIMIT</th></tr></thead><tbody>{pageRows.map(customer => <tr key={customer.id}><td>{customer.name}</td><td>{customer.phone || '—'}</td><td>{customer.type}</td><td>LKR {customer.creditLimit}</td></tr>)}</tbody></table></div>}</CachedRecordPagination></section></>}
        {activeModule === 'purchasing' && <PurchaseForm products={purchaseProducts} suppliers={workspace.suppliers} locations={workspace.locations} userId={profile.id}/>}
        {activeModule === 'inventory' && <>{hasPermission(profile.role, 'inventory.adjust') && <AdjustmentWorkspace products={adjustmentProducts} locations={workspace.locations} balances={workspace.balances} userId={profile.id} role={profile.role} serverRows={[]}/>}{hasPermission(profile.role, 'inventory.transfer') && <TransferWorkspace products={adjustmentProducts} locations={workspace.locations} availableStock={workspace.availableStock} userId={profile.id} role={profile.role} serverRows={[]}/>}</>}
        {activeModule === 'farm' && <FarmWorkspace initialTanks={workspace.tanks.map(row => ({ id: String(row.id || ''), name: String(row.name || ''), type: row.type === 'pond' ? 'pond' as const : 'tank' as const, capacityLitres: String(row.capacityLitres || '0'), currentFishCount: Number(row.currentFishCount || 0), status: row.status === 'maintenance' || row.status === 'inactive' ? row.status : 'active' as const, location: String(row.location || ''), notes: String(row.notes || ''), createdAt: String(row.createdAt || '') }))} initialBatches={workspace.batches.map(row => ({ id: String(row.id || ''), batchCode: String(row.batchCode || ''), species: String(row.species || ''), ...(row.tankId ? { tankId: String(row.tankId) } : {}), tankLabel: String(row.tankLabel || ''), producedQuantity: String(row.producedQuantity || '0'), remainingQuantity: String(row.remainingQuantity || '0'), costingStatus: String(row.costingStatus || 'unknown'), status: String(row.status || 'active'), occurredAt: String(row.occurredAt || '') }))} initialEvents={workspace.farmEvents.map(row => ({ id: String(row.id || ''), type: String(row.type || ''), batchId: String(row.batchId || ''), ...(row.tankId ? { tankId: String(row.tankId) } : {}), quantity: String(row.quantity || '0'), ...(row.reason ? { reason: String(row.reason) } : {}), notes: String(row.notes || ''), occurredAt: String(row.occurredAt || '') }))} initialTankEvents={workspace.tankEvents.map(row => ({ id: String(row.id || ''), tankId: String(row.tankId || ''), type: String(row.type || ''), ...(row.tankName ? { tankName: String(row.tankName) } : {}), ...(row.tankType ? { tankType: String(row.tankType) } : {}), ...(row.capacityLitres ? { capacityLitres: String(row.capacityLitres) } : {}), ...(row.status ? { status: String(row.status) } : {}), ...(row.location ? { location: String(row.location) } : {}), notes: String(row.notes || ''), occurredAt: String(row.occurredAt || '') }))} userId={profile.id}/>}
        {activeModule === 'service' && <ServiceWorkspace initialJobs={workspace.serviceJobs as never[]} initialEvents={workspace.serviceEvents as never[]} initialMaterials={workspace.serviceMaterials as never[]} materialProducts={serviceProducts as never[]} customers={workspace.customers.map(customer => ({ id: customer.id, name: customer.name, phone: customer.phone })) as never[]} technicians={[]} locations={[]} userId={profile.id} userName={profile.name} role={profile.role} canViewCosts={hasPermission(profile.role, 'accounting.read')}/>}
        {activeModule === 'payments' && <>{hasPermission(profile.role, 'customers.payment') && <PaymentForm kind="customer" parties={paymentParties('customer')} userId={profile.id} canPay cashSession={null} offline/>}{hasPermission(profile.role, 'suppliers.payment') && <PaymentForm kind="supplier" parties={paymentParties('supplier')} userId={profile.id} canPay cashSession={null}/>}</>}
        {activeModule === 'sync' && <section className="form-panel erp-sync-queue"><div className="form-panel-head"><div><h3>Pending synchronization</h3><p>Every item stays on this device until the server acknowledges it.</p></div><button type="button" className="outline-button" disabled={!online || busy} onClick={() => void syncNow()}><RefreshCw size={14}/>{busy ? 'Syncing…' : 'Retry now'}</button></div>{error && <p className="form-error" role="alert">{error}</p>}{workspace.pending.length ? <CachedRecordPagination rows={workspace.pending} label="Saved operations">{pageRows => <div className="table-wrap"><table><thead><tr><th>RECORD</th><th>STATUS</th><th>CREATED</th><th>DETAIL</th></tr></thead><tbody>{pageRows.map(operation => <tr key={operation.operationId}><td>{operation.kind}</td><td><span className={`erp-sync-pill status-${operation.status}`}>{operation.status === 'pending' ? 'Pending synchronization' : operation.status}</span></td><td>{new Date(operation.createdAt).toLocaleString('en-LK', { timeZone: 'Asia/Colombo' })}</td><td>{operation.lastError || (operation.status === 'pending' ? 'Waiting to sync' : 'Review required')}</td></tr>)}</tbody></table></div>}</CachedRecordPagination> : <div className="empty-state"><h3>Everything is synchronized</h3><p>New offline changes will appear here and upload automatically after the connection returns.</p></div>}</section>}
        {activeModule === 'settings' && hasPermission(profile.role, 'settings.manage') && <BusinessSettingsWorkspace userId={profile.id} businessName={workspace.businessName} revision={workspace.businessRevision} settings={workspace.businessSettings}/>}
        {activeModule === 'unavailable' && <section className="form-panel erp-offline-unavailable"><h2>This module needs a live connection</h2><p>Its records are not available in this device’s offline cache. Your saved offline sales, inventory, customer, purchasing, farm, and service changes remain queued and will sync automatically when the connection returns.</p></section>}
      </section>
      <footer className="erp-offline-footer"><span>Local changes stay on this device until the server confirms them.</span><span>Server permissions, stock and accounting rules apply when synchronization completes.</span></footer>
    </DashboardFrame>;
}
