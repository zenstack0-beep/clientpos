import { redirect } from 'next/navigation';
import { Fish, LayoutDashboard, Waves, Wrench } from 'lucide-react';
import Link from 'next/link';
import { requireUser } from '@/lib/auth/current-user';
import { LogoutButton } from './logout-button';
import { hasPermission } from '@/lib/auth/permissions';

export const dynamic = 'force-dynamic';

const initialDivisions = [
  { id: 'aquarium-shop', name: 'Aquarium Shop', description: 'POS sales, goods receiving, products and customer records', Icon: Fish },
  { id: 'fish-farm', name: 'Fish Farm', description: 'Division is configured; production workflows are still in progress', Icon: Waves },
  { id: 'aquarium-service', name: 'Aquarium Service', description: 'Schedule service jobs, assign technicians and track visits; contracts and billing are still in progress', Icon: Wrench }
];

export default async function DashboardPage() {
  let context;
  try { context = await requireUser(); } catch (error) { if (error instanceof Error && error.message.includes('MONGODB_')) return <main className="offline-page"><p className="eyebrow">WORKSPACE CONFIGURATION</p><h1>Connect the Blue Water database</h1><p>Set the dedicated database and authentication environment variables before signing in.</p><a href="/setup">Continue to setup</a></main>; throw error; }
  const [business, divisions] = await Promise.all([
    context.database.collection<{ _id: string; name: string }>('business_config').findOne({ _id: 'main' }, { projection: { name: 1 } }),
    context.database.collection('divisions').find<{ id: string; name: string; active: boolean }>({ active: true }, { projection: { _id: 0, id: 1, name: 1, active: 1 } }).toArray()
  ]);
  if (!business) redirect('/setup');
  const divisionMap = new Map(divisions.map(item => [item.id, item]));
  return <main className="dashboard-shell">
    <aside className="dashboard-side"><Link className="brand" href="/dashboard"><span className="brand-mark">BW</span><span><b>Blue Water</b><small>AQUARIUM</small></span></Link><p className="side-label">WORKSPACE</p><nav><Link className="side-link active" href="/dashboard"><LayoutDashboard size={16} />Overview</Link><Link className="side-link" href="/dashboard/pos">Shop POS</Link><Link className="side-link" href="/dashboard/sales">Sales history</Link><Link className="side-link" href="/dashboard/inventory">Inventory</Link><Link className="side-link" href="/dashboard/products">Products</Link><Link className="side-link" href="/dashboard/customers">Customers</Link><Link className="side-link" href="/dashboard/suppliers">Suppliers</Link><Link className="side-link" href="/dashboard/purchases">Purchases</Link>{hasPermission(context.user.role, 'service.manage') && <Link className="side-link" href="/dashboard/service">Aquarium service</Link>}{hasPermission(context.user.role, 'users.manage') && <Link className="side-link" href="/dashboard/users">Staff access</Link>}</nav><span className="side-spacer" /><p className="side-label">LKR · ASIA/COLOMBO</p></aside>
    <section className="dashboard-main"><header className="dashboard-top"><h1>{business.name}</h1><div className="dashboard-actions"><span className="user-chip">{context.user.name} · {context.user.role}</span><LogoutButton /></div></header><div className="dashboard-intro"><p className="eyebrow">BUSINESS OVERVIEW</p><h2>Good day, {context.user.name.split(' ')[0]}.</h2><p>Shop sales and purchasing are available. Fish farm and aquarium service workflows are in progress; accounting and consolidated reporting remain under implementation.</p></div><div className="dashboard-divisions">{initialDivisions.map(({ id, name, description, Icon }) => { const division = divisionMap.get(id); return <article className="dashboard-division" key={id}><Icon size={19} color="#0d9488" strokeWidth={1.7} /><h3>{division?.name || name}</h3><p>{description}</p></article>; })}</div><section className="empty-state"><h3>Your workspace is ready for its first records</h3><p>Operational totals will appear after products, suppliers, customers and transactions are entered. No sample sales, balances or inventory have been created.</p></section></section>
  </main>;
}
