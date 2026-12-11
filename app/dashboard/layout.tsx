import type { ReactNode } from 'react';
import { OutboxSync } from './outbox-sync';
import { requireUser } from '@/lib/auth/current-user';

export default async function DashboardLayout({ children }: { children: ReactNode }) {
  const { user } = await requireUser();
  return <><OutboxSync userId={user.id} role={user.role} />{children}</>;
}
