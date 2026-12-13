import { ScopedSalesHistory, type SalesHistoryParams } from './scoped-sales-history';

export const dynamic = 'force-dynamic';

export default async function SalesPage({ searchParams }: { searchParams: Promise<SalesHistoryParams> }) {
  return ScopedSalesHistory({ searchParams, divisionId: 'aquarium-shop' });
}
