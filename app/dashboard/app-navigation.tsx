'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Boxes, CalendarDays, Fish, LayoutDashboard, PackageCheck, ReceiptText, RefreshCw,
  ShoppingCart, ShieldCheck, Store, Truck, UsersRound, Wallet, Waves, Wrench
} from 'lucide-react';
import { hasPermission } from '@/lib/auth/permissions';

const groups = [
  {
    label: 'Workspace',
    links: [{ label: 'Overview', href: '/dashboard', Icon: LayoutDashboard, any: ['business.read'] }]
  },
  {
    label: 'Sales',
    links: [
      { label: 'Shop POS', href: '/dashboard/pos', Icon: ShoppingCart, any: ['sales.create'] },
      { label: 'Sales history', href: '/dashboard/sales', Icon: ReceiptText, any: ['sales.read.all', 'sales.read.own'] },
      { label: 'Cash registers', href: '/dashboard/cash-registers', Icon: Wallet, any: ['cash.drawer.move'] }
    ]
  },
  {
    label: 'Inventory & purchasing',
    links: [
      { label: 'Inventory', href: '/dashboard/inventory', Icon: Boxes, any: ['inventory.read'] },
      { label: 'Products', href: '/dashboard/products', Icon: Store, any: ['products.read'] },
      { label: 'Purchases', href: '/dashboard/purchases', Icon: PackageCheck, any: ['purchases.manage'] },
      { label: 'Suppliers', href: '/dashboard/suppliers', Icon: Truck, any: ['suppliers.manage'] }
    ]
  },
  {
    label: 'Business operations',
    links: [
      { label: 'Customers', href: '/dashboard/customers', Icon: UsersRound, any: ['customers.read'] },
      { label: 'Fish farm', href: '/dashboard/farm', Icon: Fish, any: ['farm.manage'] },
      { label: 'Aquarium service', href: '/dashboard/service', Icon: Wrench, any: ['service.manage'] },
      { label: 'Service calendar', href: '/dashboard/service/calendar', Icon: CalendarDays, any: ['service.manage'] }
    ]
  },
  {
    label: 'Administration',
    links: [{ label: 'Staff & devices', href: '/dashboard/users', Icon: ShieldCheck, any: ['users.manage'] }]
  }
] as const;

export function AppNavigation({ role, offlineMode = false, selectedHref, onOfflineNavigate }: { role: string; offlineMode?: boolean; selectedHref?: string; onOfflineNavigate?: (href: string) => void }) {
  const pathname = usePathname();
  const [query, setQuery] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);
  const currentPath = offlineMode ? selectedHref : pathname;
  const isPos = currentPath === '/dashboard/pos';
  const visibleGroups = useMemo(() => groups.map(group => ({
    ...group,
    links: group.links.filter(link => link.any.some(permission => hasPermission(role, permission as Parameters<typeof hasPermission>[1])))
      .filter(link => !query.trim() || `${group.label} ${link.label}`.toLowerCase().includes(query.trim().toLowerCase()))
  })).filter(group => group.links.length), [role, query]);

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
          return <Link href={href} onClick={offlineMode ? event => { event.preventDefault(); onOfflineNavigate?.(href); } : undefined} className={`erp-nav-link${active ? ' active' : ''}`} aria-current={active ? 'page' : undefined} key={href}>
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
  </div>;
}
