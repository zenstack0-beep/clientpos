import Link from 'next/link';

export function ServiceSectionTabs({ active }: { active: 'jobs' | 'calendar' | 'locations' | 'contracts' | 'fuel' }) {
  const links = [
    { id: 'jobs', href: '/dashboard/service', label: 'Jobs' },
    { id: 'calendar', href: '/dashboard/service/calendar', label: 'Calendar' },
    { id: 'locations', href: '/dashboard/service/locations', label: 'Customer locations' },
    { id: 'contracts', href: '/dashboard/service/contracts', label: 'Contracts' },
    { id: 'fuel', href: '/dashboard/service/fuel', label: 'Diesel' }
  ] as const;
  return <nav className="service-section-tabs" aria-label="Aquarium service">{links.map(link => link.id === 'calendar' ? <a key={link.id} className={link.id === active ? 'active' : ''} aria-current={link.id === active ? 'page' : undefined} href={link.href}>{link.label}</a> : <Link key={link.id} className={link.id === active ? 'active' : ''} aria-current={link.id === active ? 'page' : undefined} href={link.href}>{link.label}</Link>)}</nav>;
}
