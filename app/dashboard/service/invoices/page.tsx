import { ScopedSalesHistory, type SalesHistoryParams } from '../../sales/scoped-sales-history';

export const dynamic = 'force-dynamic';

export default async function ServiceInvoicesPage({ searchParams }: { searchParams: Promise<SalesHistoryParams> }) {
  return ScopedSalesHistory({ searchParams, divisionId: 'aquarium-service' });
}
