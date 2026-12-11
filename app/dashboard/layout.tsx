import type { ReactNode } from 'react';
import { Suspense } from 'react';
import { requireUser } from '@/lib/auth/current-user';
import { DashboardFrame, DashboardFrameFallback } from './dashboard-frame';
import { defaultBusinessSettings, readBusinessSettings, type BusinessSettings } from '@/lib/settings/business-settings';

async function AuthenticatedWorkspace({ children }: { children: ReactNode }) {
  const { user, database } = await requireUser();
  const business = await database.collection<{ _id: string; name?: string; settings?: unknown }>('business_config').findOne({ _id: 'main' }, { projection: { _id: 0, name: 1, settings: 1 } });
  const workspaceBusiness: { name: string; settings: BusinessSettings } = { name: business?.name || 'Blue Water Aquarium', settings: business?.settings ? readBusinessSettings(business.settings) : defaultBusinessSettings };
  return <DashboardFrame user={user} business={workspaceBusiness}>{children}</DashboardFrame>;
}

export default function DashboardLayout({ children }: { children: ReactNode }) {
  return <Suspense fallback={<DashboardFrameFallback />}><AuthenticatedWorkspace>{children}</AuthenticatedWorkspace></Suspense>;
}
