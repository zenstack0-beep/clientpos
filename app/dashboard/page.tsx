import { redirect } from 'next/navigation';
import { requireUser } from '@/lib/auth/current-user';
import { defaultBusinessSettings, readBusinessSettings } from '@/lib/settings/business-settings';
import { loadOverviewSummary } from '@/modules/dashboard/overview';
import { OverviewDashboard } from './overview/overview-dashboard';

export const dynamic = 'force-dynamic';

export default async function DashboardPage() {
  let context;
  try { context = await requireUser(); } catch (error) {
    if (error instanceof Error && error.message.includes('MONGODB_')) return <section className="offline-page"><p className="eyebrow">WORKSPACE CONFIGURATION</p><h1>Connect the Blue Water database</h1><p>Set the dedicated database and authentication environment variables before signing in.</p><a href="/setup">Continue to setup</a></section>;
    throw error;
  }
  const [business, summary] = await Promise.all([
    context.database.collection<{ _id: string; name?: string; settings?: unknown }>('business_config').findOne({ _id: 'main' }, { projection: { _id: 0, name: 1, settings: 1 } }),
    loadOverviewSummary(context.database, context.user, { from: null, to: null, divisionId: null, locationId: null })
  ]);
  if (!business) redirect('/setup');
  const settings = business.settings ? readBusinessSettings(business.settings) : defaultBusinessSettings;
  return <div className="dashboard-shell"><section className="dashboard-main dashboard-main-wide"><OverviewDashboard initialSummary={summary} userId={context.user.id} role={context.user.role} currency={settings.currencySymbol}/></section></div>;
}
