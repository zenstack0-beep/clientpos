import Link from 'next/link';
import { LogoutButton } from './logout-button';
import { AppNavigation } from './app-navigation';
import { ConnectionStatus } from './connection-status';
import { OutboxSync } from './outbox-sync';

type WorkspaceUser = { id: string; name: string; role: string };

export function DashboardFrame({ user, children }: { user: WorkspaceUser; children: React.ReactNode }) {
  const initials = user.name.split(/\s+/).slice(0, 2).map(part => part[0]).join('').toUpperCase();
  return <div className="erp-app-shell">
    <aside className="erp-sidebar">
      <Link className="erp-brand" href="/dashboard" aria-label="Blue Water Aquarium overview">
        <span className="brand-mark">BW</span>
        <span><b>Blue Water</b><small>AQUARIUM ERP</small></span>
      </Link>
      <AppNavigation role={user.role} />
      <div className="erp-sidebar-footer">
        <span className="erp-avatar" aria-hidden="true">{initials || 'BW'}</span>
        <span className="erp-user-details"><b>{user.name}</b><small>{user.role.replaceAll('_', ' ')}</small></span>
        <LogoutButton />
      </div>
    </aside>
    <div className="erp-main-column">
      <header className="erp-toolbar">
        <div className="erp-workspace-label"><b>Blue Water Aquarium</b><span>Business workspace</span></div>
        <div className="erp-toolbar-tools"><ConnectionStatus /><Link className="erp-offline-link" href="/offline">Offline workspace</Link><span className="erp-toolbar-divider" aria-hidden="true" /><span className="erp-timezone">LKR <i /> Asia/Colombo</span><span className="erp-mobile-user">{user.name}</span><span className="erp-mobile-logout"><LogoutButton /></span></div>
      </header>
      <main className="erp-page-slot">{children}</main>
    </div>
    <OutboxSync userId={user.id} role={user.role} />
  </div>;
}

export function DashboardFrameFallback() {
  return <div className="erp-app-shell" aria-busy="true" aria-label="Loading workspace">
    <aside className="erp-sidebar erp-sidebar-loading"><div className="erp-brand"><span className="brand-mark">BW</span><span><b>Blue Water</b><small>AQUARIUM ERP</small></span></div><p>Opening secure workspace…</p><div className="erp-loading-nav"><i /><i /><i /><i /></div></aside>
    <main className="erp-loading-main"><div className="erp-loading-line short" /><div className="erp-loading-line title" /><div className="erp-loading-cards"><i /><i /><i /></div><div className="erp-loading-table"><i /><i /><i /><i /><i /></div></main>
  </div>;
}
