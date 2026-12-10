import type { ReactNode } from 'react';
import { OutboxSync } from './outbox-sync';

export default function DashboardLayout({ children }: { children: ReactNode }) {
  return <><OutboxSync />{children}</>;
}
