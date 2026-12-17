import type { ShopSalesBreakdown } from '@/modules/shop/sale-classification';
import type { DivisionPerformance } from './division-performance';

export type OverviewRange = { from: string; to: string };
export type OverviewDivisionOption = { id: string; name: string };
export type OverviewLocationOption = { id: string; name: string; divisionIds: string[] };

export type OverviewSummary = {
  generatedAt: string;
  range: OverviewRange;
  previousRange: OverviewRange;
  filters: { divisionId: string; locationId: string };
  divisions: OverviewDivisionOption[];
  locations: OverviewLocationOption[];
  permissions: { financial: boolean; inventory: boolean; farm: boolean; service: boolean };
  financial: null | {
    divisionPerformance?: DivisionPerformance | null;
    salesAmount: string;
    shopSalesIncluded: boolean;
    salesCount: number;
    serviceFinance?: { netInvoiced: string; netPayments: string; outstanding: string; count: number } | null;
    shopSalesByType?: ShopSalesBreakdown;
    salesByDivision?: Record<string, { amount: string; count: number }>;
    salesDiscounts: string;
    averageInvoice: string;
    purchaseAmount: string;
    purchaseCount: number;
    customerReceivables: string;
    customerAdvances: string;
    supplierPayables: string;
    supplierAdvances: string;
    inventoryValue: string | null;
    previous: { salesAmount: string; salesCount: number; purchaseAmount: string; purchaseCount: number };
  };
  operations: {
    productCount: number | null;
    customerCount: number | null;
    supplierCount: number | null;
    trackedProductCount: number | null;
    lowStockCount: number | null;
    outOfStockCount: number | null;
    inventoryValueByLocation: Array<{ locationId: string; name: string; value: string }>;
    openCashSessions: number | null;
    farm: null | { activeTanks: number; liveFish: number; batches: number; produced: string; mortalities: number; mortalityQuantity: string };
    service: null | { openJobs: number; overdueJobs: number; upcomingJobs: number };
  };
  trends: Array<{ date: string; sales: string; purchases: string }>;
  topProducts: Array<{ id: string; name: string; quantity: string; sales: string }>;
  activity: Array<{ id: string; kind: 'sale' | 'purchase' | 'farm' | 'service'; reference: string; summary: string; divisionId: string; employee: string; amount: string | null; occurredAt: string; href: string }>;
};

export type OverviewFactsOffline = {
  products: number;
  customers: number;
  suppliers: number;
  stockValue: string | null;
  lowStock: number;
  outOfStock: number;
  activeTanks: number;
  liveFish: number;
  openJobs: number;
  overdueJobs: number;
  pendingOperations: number;
  conflictOperations: number;
  lastSyncAt: number | null;
};
