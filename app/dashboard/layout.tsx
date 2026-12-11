import type { ReactNode } from 'react';
import { Suspense } from 'react';
import { requireUser } from '@/lib/auth/current-user';
import { DashboardFrame, DashboardFrameFallback } from './dashboard-frame';

async function AuthenticatedWorkspace({ children }: { children: ReactNode }) {
  const { user } = await requireUser();
  return <DashboardFrame user={user}>{children}</DashboardFrame>;
}

export default function DashboardLayout({ children }: { children: ReactNode }) {
  return <Suspense fallback={<DashboardFrameFallback />}><AuthenticatedWorkspace>{children}</AuthenticatedWorkspace></Suspense>;
}
