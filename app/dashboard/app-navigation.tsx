'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Boxes, CalendarDays, Fish, LayoutDashboard, PackageCheck, ReceiptText, RefreshCw,
  MoreHorizontal, Settings2, ShoppingCart, ShieldCheck, Store, Truck, UsersRound, Wallet, Waves, Wrench
} from 'lucide-react';
import { hasPermission } from '@/lib/auth/permissions';

const groups = [
  {
    label: 'Workspace',
    links: [
      { label: 'Dashboard', href: '/dashboard', Icon: LayoutDashboard, any: ['business.read'] },
      { label: 'Point of Sale', href: '/dashboard/pos', Icon: ShoppingCart, any: ['sales.create'] },
      { label: 'Sales & Returns', href: '/dashboard/sales', Icon: ReceiptText, any: ['sales.read.all', 'sales.read.own'] },
      { label: 'Farm Dashboard', href: '/dashboard/farm', Icon: Fish, any: ['farm.manage'] },
      { label: 'Service Dashboard', href: '/dashboard/service', Icon: Wrench, any: ['service.manage'] }
    ]
  },
  {
    label: 'Inventory and purchasing',
    links: [
      { label: 'Products', href: '/dashboard/products', Icon: Store, any: ['products.read'] },
      { label: 'Inventory', href: '/dashboard/inventory', Icon: Boxes, any: ['inventory.read'] },
      { label: 'Purchases', href: '/dashboard/purchases', Icon: PackageCheck, any: ['purchases.manage'] },
      { label: 'Suppliers', href: '/dashboard/suppliers', Icon: Truck, any: ['suppliers.manage'] }
    ]
  },
  {
    label: 'Operations',
    links: [
      { label: 'Customers', href: '/dashboard/customers', Icon: UsersRound, any: ['customers.read'] },
      { label: 'Cash registers', href: '/dashboard/cash-registers', Icon: Wallet, any: ['cash.drawer.move'] },
      { label: 'Expenses', href: '/dashboard/expenses', Icon: ReceiptText, any: ['accounting.read'], onlineOnly: true },
      { label: 'Service calendar', href: '/dashboard/service/calendar', Icon: CalendarDays, any: ['service.manage'] }
    ]
  },
  {
    label: 'Administration',
    links: [
      { label: 'Staff & payroll', href: '/dashboard/staff', Icon: UsersRound, any: ['accounting.read'], onlineOnly: true },
      { label: 'Staff & devices', href: '/dashboard/users', Icon: ShieldCheck, any: ['users.manage'] },
      { label: 'Settings', href: '/dashboard/settings', Icon: Settings2, any: ['settings.manage'] }
    ]
  }
] as const;

export function AppNavigation({ role, offlineMode = false, selectedHref, onOfflineNavigate }: { role: string; offlineMode?: boolean; selectedHref?: string; onOfflineNavigate?: (href: string) => void }) {
  const pathname = usePathname();
  const [query, setQuery] = useState('');
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const moreRef = useRef<HTMLButtonElement>(null);
  const currentPath = offlineMode ? selectedHref : pathname;
  function navigateWhenOffline(event: React.MouseEvent<HTMLAnchorElement>, href: string) {
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
    if (offlineMode) {
      event.preventDefault();
      onOfflineNavigate?.(href);
    } else if (!navigator.onLine && navigator.serviceWorker?.controller) {
      // An actual navigation lets the service worker serve the saved offline app.
      // Stay on the current form until the user chooses a different module.
      event.preventDefault();
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- A document navigation is needed for the offline service worker.
      window.location.assign(`/offline?from=${encodeURIComponent(href)}`);
    } else if (href === '/dashboard/service/calendar') {
      // Use a document navigation instead of retaining the prior module view.
      event.preventDefault();
      window.location.assign(href);
    }
  }
  const isPos = currentPath === '/dashboard/pos';
  const allowedGroups = useMemo(() => groups.map(group => ({
    ...group,
    links: group.links.filter(link => (!offlineMode || !('onlineOnly' in link)) && link.any.some(permission => hasPermission(role, permission as Parameters<typeof hasPermission>[1])))
  })).filter(group => group.links.length), [role, offlineMode]);
  const visibleGroups = useMemo(() => allowedGroups.map(group => ({
    ...group,
    links: group.links.filter(link => !query.trim() || `${group.label} ${link.label}`.toLowerCase().includes(query.trim().toLowerCase()))
  })).filter(group => group.links.length), [allowedGroups, query]);
  const allVisibleLinks = useMemo(() => allowedGroups.flatMap(group => group.links), [allowedGroups]);
  const [drawerQuery, setDrawerQuery] = useState('');
  const mobileQuickLinks = useMemo(() => ['/dashboard', '/dashboard/pos', '/dashboard/inventory'].flatMap(href => {
    const link = allVisibleLinks.find(item => item.href === href);
    return link ? [link] : [];
  }), [allVisibleLinks]);

  useEffect(() => {
    function focusModuleSearch(event: KeyboardEvent) {
      const target = event.target;
      const typing = target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));
      if (event.key !== '/' || typing || currentPath === '/dashboard/pos') return;
      event.preventDefault();
      searchRef.current?.focus();
    }
    window.addEventListener('keydown', focusModuleSearch);
    return () => window.removeEventListener('keydown', focusModuleSearch);
  }, [currentPath]);

  useEffect(() => {
    if (!mobileMoreOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setMobileMoreOpen(false);
      moreRef.current?.focus();
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [mobileMoreOpen]);

  const drawerLinks = allVisibleLinks.filter(link => !mobileQuickLinks.some(quick => quick.href === link.href) && link.label.toLowerCase().includes(drawerQuery.trim().toLowerCase()));
  return <div className="erp-navigation">
    <label className="erp-nav-search">
      <span aria-hidden="true">⌕</span>
      <input ref={searchRef} value={query} onChange={event => setQuery(event.target.value)} aria-label="Find a module" placeholder="Find a module…" />
      {isPos ? <kbd>POS</kbd> : <kbd>/</kbd>}
    </label>
    <nav aria-label="Business modules" className="erp-nav-groups">
      {visibleGroups.map(group => <section className="erp-nav-group" key={group.label}>
        <p>{group.label}</p>
        {group.links.map(({ label, href, Icon }) => {
          const active = offlineMode
            ? selectedHref === href || (href !== '/dashboard' && !!selectedHref?.startsWith(`${href}/`))
            : href === '/dashboard' ? pathname === href : pathname === href || pathname.startsWith(`${href}/`);
          return <Link href={href} prefetch={href === '/dashboard/staff' || href === '/dashboard/expenses' || href === '/dashboard/service/calendar' ? false : undefined} onClick={event => navigateWhenOffline(event, href)} className={`erp-nav-link${active ? ' active' : ''}`} aria-current={active ? 'page' : undefined} key={href}>
            <Icon size={16} strokeWidth={1.8} aria-hidden="true" /><span>{label}</span>
          </Link>;
        })}
      </section>)}
      {offlineMode && (!query.trim() || 'device synchronization'.includes(query.trim().toLowerCase())) && <section className="erp-nav-group">
        <p>Device</p>
        <Link href="/dashboard/sync" onClick={event => { event.preventDefault(); onOfflineNavigate?.('/dashboard/sync'); }} className={`erp-nav-link${selectedHref === '/dashboard/sync' ? ' active' : ''}`} aria-current={selectedHref === '/dashboard/sync' ? 'page' : undefined}>
          <RefreshCw size={16} strokeWidth={1.8} aria-hidden="true" /><span>Synchronization</span>
        </Link>
      </section>}
      {!visibleGroups.length && !(offlineMode && (!query.trim() || 'device synchronization'.includes(query.trim().toLowerCase()))) && <p className="erp-nav-empty">No matching module.</p>}
    </nav>
    <nav className="erp-mobile-navigation" aria-label="Mobile navigation">
      {mobileQuickLinks.map(({ label, href, Icon }) => {
        const active = currentPath === href || (href !== '/dashboard' && !!currentPath?.startsWith(`${href}/`));
        return <Link key={href} href={href} onClick={event => navigateWhenOffline(event, href)} className={active ? 'active' : undefined} aria-current={active ? 'page' : undefined}><Icon size={19}/><span>{href === '/dashboard' ? 'Home' : href === '/dashboard/pos' ? 'POS' : label}</span></Link>;
      })}
      <button ref={moreRef} type="button" className={mobileMoreOpen ? 'active' : undefined} aria-expanded={mobileMoreOpen} aria-controls="erp-mobile-module-drawer" onClick={() => { if (!mobileMoreOpen) setDrawerQuery(''); setMobileMoreOpen(value => !value); }}><MoreHorizontal size={20}/><span>More</span></button>
    </nav>
    {mobileMoreOpen && <div className="erp-mobile-drawer" id="erp-mobile-module-drawer">
      <div className="erp-mobile-drawer-head"><b>Business modules</b><button type="button" onClick={() => { setMobileMoreOpen(false); moreRef.current?.focus(); }} aria-label="Close module menu">×</button></div>
      <label className="workspace-module-search"><span>Find a module</span><input value={drawerQuery} onChange={event => setDrawerQuery(event.target.value)} placeholder="Search modules…"/></label>
      <nav aria-label="All modules">{drawerLinks.map(({ label, href, Icon }) => {
        const active = currentPath === href || !!currentPath?.startsWith(`${href}/`);
        return <Link key={href} href={href} prefetch={href === '/dashboard/staff' || href === '/dashboard/expenses' || href === '/dashboard/service/calendar' ? false : undefined} onClick={event => { setMobileMoreOpen(false); navigateWhenOffline(event, href); }} className={active ? 'active' : undefined}><Icon size={17}/><span>{label}</span></Link>;
      })}{offlineMode && 'synchronization'.includes(drawerQuery.trim().toLowerCase()) && <Link href="/dashboard/sync" onClick={event => { event.preventDefault(); setMobileMoreOpen(false); onOfflineNavigate?.('/dashboard/sync'); }}><RefreshCw size={17}/><span>Synchronization</span></Link>}</nav>
      {!drawerLinks.length && !(offlineMode && 'synchronization'.includes(drawerQuery.trim().toLowerCase())) && <p className="workspace-module-empty" role="status">No matching module.</p>}
    </div>}
  </div>;
}
