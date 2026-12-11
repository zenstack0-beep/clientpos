import { redirect } from 'next/navigation';
import { requireUser } from '@/lib/auth/current-user';
import { hasPermission } from '@/lib/auth/permissions';
import { defaultBusinessSettings, readBusinessSettings } from '@/lib/settings/business-settings';
import { BusinessSettingsWorkspace } from './settings-workspace';

export const dynamic = 'force-dynamic';

export default async function BusinessSettingsPage() {
  const { user, database } = await requireUser();
  if (!hasPermission(user.role, 'settings.manage')) redirect('/dashboard');
  const business = await database.collection<{ _id: string; name: string; settings?: unknown; revision?: number }>('business_config').findOne({ _id: 'main' }, { projection: { _id: 0, name: 1, settings: 1, revision: 1 } });
  return <div className="dashboard-shell"><section className="dashboard-main"><header className="dashboard-top"><h1>Settings</h1><span className="user-chip">{user.name}</span></header><BusinessSettingsWorkspace userId={user.id} businessName={business?.name || 'Blue Water Aquarium'} revision={Number(business?.revision || 0)} settings={business?.settings ? readBusinessSettings(business.settings) : defaultBusinessSettings}/></section></div>;
}
