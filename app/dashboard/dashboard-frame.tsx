'use client';

import Link from 'next/link';
import Image from 'next/image';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { ChevronRight, LockKeyhole, PanelsTopLeft } from 'lucide-react';
import { clearActiveOfflineProfile, saveOfflineProfile } from '@/lib/offline/offline-auth';
import { LogoutButton } from './logout-button';
import { AppNavigation } from './app-navigation';
import { ConnectionStatus } from './connection-status';
import { OutboxSync } from './outbox-sync';
import { businessIconDataUrl, defaultBusinessSettings, type BusinessSettings } from '@/lib/settings/business-settings';

type WorkspaceUser = { id: string; username: string; name: string; role: string };
type WorkspaceBusiness = { name: string; settings: BusinessSettings };

export function DashboardFrame({ user, children, offlineMode = false, selectedHref, onOfflineNavigate, business = { name: 'Blue Water Aquarium', settings: defaultBusinessSettings } }: { user: WorkspaceUser; children: ReactNode; offlineMode?: boolean; selectedHref?: string; onOfflineNavigate?: (href: string) => void; business?: WorkspaceBusiness }) {
  const router = useRouter();
  const [brand, setBrand] = useState(business);
  const initials = user.name.split(/\s+/).slice(0, 2).map(part => part[0]).join('').toUpperCase();
  useEffect(() => {
    if (!offlineMode) void saveOfflineProfile(user).catch(() => undefined);
  }, [offlineMode, user]);
  useEffect(() => {
    document.documentElement.style.setProperty('--erp-accent', brand.settings.themeColor);
    document.documentElement.style.setProperty('--teal', brand.settings.themeColor);
    document.documentElement.style.colorScheme = brand.settings.darkMode ? 'dark' : 'light';
    document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')?.setAttribute('content', brand.settings.darkMode ? '#101c29' : brand.settings.themeColor);
    document.querySelectorAll<HTMLLinkElement>('link[rel~="icon"]').forEach(link => { link.href = businessIconDataUrl(brand.name, brand.settings); });
    const update = (event: Event) => {
      const data = (event as CustomEvent<{ name?: string; settings?: BusinessSettings }>).detail;
      if (data?.settings) {
        const name = data.name || brand.name;
        setBrand({ name, settings: data.settings });
        document.querySelectorAll<HTMLLinkElement>('link[rel~="icon"]').forEach(link => { link.href = businessIconDataUrl(name, data.settings!); });
      }
    };
    window.addEventListener('bw-business-settings-updated', update);
    return () => window.removeEventListener('bw-business-settings-updated', update);
  }, [brand]);
  async function lockLocalWorkspace() {
    await clearActiveOfflineProfile();
    router.replace('/login');
  }
  return <div className={`erp-app-shell${offlineMode ? ' erp-offline-app' : ''}`} data-theme={brand.settings.darkMode ? 'dark' : 'light'} style={{ '--erp-accent': brand.settings.themeColor, '--teal': brand.settings.themeColor } as CSSProperties}>
    <a className="workspace-skip" href="#workspace-content">Skip to content</a>
    <aside className="erp-sidebar">
      <Link className="erp-brand" href="/dashboard" onClick={offlineMode ? event => { event.preventDefault(); onOfflineNavigate?.('/dashboard'); } : undefined} aria-label={`${brand.name} overview`}>
        <span className="brand-mark">{brand.settings.logoDataUrl ? <Image src={brand.settings.logoDataUrl} alt="" width={96} height={96} unoptimized/> : 'BW'}</span>
        <span><b>{brand.name}</b><small>{brand.settings.tagline || 'BUSINESS ERP'}</small></span>
      </Link>
      <AppNavigation role={user.role} offlineMode={offlineMode} selectedHref={selectedHref} onOfflineNavigate={onOfflineNavigate} />
      <div className="erp-sidebar-footer">
        <span className="erp-avatar" aria-hidden="true">{initials || 'BW'}</span>
        <span className="erp-user-details"><b>{user.name}</b><small>{user.role.replaceAll('_', ' ')}</small></span>
        {offlineMode ? <button className="text-button erp-lock-device" type="button" onClick={() => void lockLocalWorkspace()}><LockKeyhole size={13} aria-hidden="true"/><span>Lock device</span></button> : <LogoutButton />}
      </div>
    </aside>
    <div className="erp-main-column">
      <header className="erp-toolbar">
        <div className="erp-workspace-label"><PanelsTopLeft size={17} aria-hidden="true"/><span>Workspace</span><ChevronRight className="workspace-crumb" size={14} aria-hidden="true"/><b>{brand.name}</b></div>
        <div className="erp-toolbar-tools"><ConnectionStatus /><span className="erp-toolbar-divider" aria-hidden="true" /><span className="erp-timezone">{brand.settings.currencySymbol} <i /> Asia/Colombo</span><span className="erp-mobile-user">{user.name}</span><span className="erp-mobile-logout">{offlineMode ? <button className="text-button" type="button" onClick={() => void lockLocalWorkspace()}>Lock</button> : <LogoutButton />}</span></div>
      </header>
      <main className="erp-page-slot" id="workspace-content" tabIndex={-1}>{children}</main>
    </div>
    <OutboxSync userId={user.id} role={user.role} offlineMode={offlineMode} />
  </div>;
}

export function DashboardFrameFallback() {
  return <div className="erp-app-shell" aria-busy="true" aria-label="Loading workspace">
    <aside className="erp-sidebar erp-sidebar-loading"><div className="erp-brand"><span className="brand-mark">BW</span><span><b>Blue Water</b><small>AQUARIUM ERP</small></span></div><p>Opening secure workspace…</p><div className="erp-loading-nav"><i /><i /><i /><i /></div></aside>
    <main className="erp-loading-main"><div className="erp-loading-line short" /><div className="erp-loading-line title" /><div className="erp-loading-cards"><i /><i /><i /></div><div className="erp-loading-table"><i /><i /><i /><i /><i /></div></main>
  </div>;
}
