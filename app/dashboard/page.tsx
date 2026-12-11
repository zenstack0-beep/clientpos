import { redirect } from 'next/navigation';
import { ArrowRight, Fish, PackageCheck, ShoppingCart, UsersRound, Waves, Wrench } from 'lucide-react';
import Link from 'next/link';
import { requireUser } from '@/lib/auth/current-user';
import { hasPermission } from '@/lib/auth/permissions';

export const dynamic = 'force-dynamic';

const initialDivisions = [
  { id: 'aquarium-shop', name: 'Aquarium Shop', description: 'POS sales, goods receiving, products and customer records', Icon: Fish },
  { id: 'fish-farm', name: 'Fish Farm', description: 'Division is configured; production workflows are still in progress', Icon: Waves },
  { id: 'aquarium-service', name: 'Aquarium Service', description: 'Schedule service jobs, assign technicians and track visits; contracts and billing are still in progress', Icon: Wrench }
];

export default async function DashboardPage() {
  let context;
  try { context = await requireUser(); } catch (error) { if (error instanceof Error && error.message.includes('MONGODB_')) return <section className="offline-page"><p className="eyebrow">WORKSPACE CONFIGURATION</p><h1>Connect the Blue Water database</h1><p>Set the dedicated database and authentication environment variables before signing in.</p><a href="/setup">Continue to setup</a></section>; throw error; }
  const [business, divisions] = await Promise.all([
    context.database.collection<{ _id: string; name: string }>('business_config').findOne({ _id: 'main' }, { projection: { name: 1 } }),
    context.database.collection('divisions').find<{ id: string; name: string; active: boolean }>({ active: true }, { projection: { _id: 0, id: 1, name: 1, active: 1 } }).toArray()
  ]);
  if (!business) redirect('/setup');
  const divisionMap = new Map(divisions.map(item => [item.id, item]));
  return <div className="dashboard-shell">
    <section className="dashboard-main">
      <header className="dashboard-top"><h1>{business.name}</h1></header>
      <div className="dashboard-intro"><p className="eyebrow">OPERATIONAL WORKSPACE</p><h2>Welcome back, {context.user.name.split(' ')[0]}.</h2><p>Run shop sales, receiving, inventory and customer operations from one workspace.</p></div>
      <nav className="dashboard-quick-actions" aria-label="Common tasks">
        {hasPermission(context.user.role, 'sales.create') && <Link href="/dashboard/pos"><ShoppingCart size={14}/> New sale <ArrowRight size={13}/></Link>}
        {hasPermission(context.user.role, 'purchases.manage') && <Link href="/dashboard/purchases"><PackageCheck size={14}/> Receive stock</Link>}
        {hasPermission(context.user.role, 'products.read') && <Link href="/dashboard/products"><Fish size={14}/> Product catalogue</Link>}
        {hasPermission(context.user.role, 'customers.read') && <Link href="/dashboard/customers"><UsersRound size={14}/> Customers</Link>}
      </nav>
      <div className="dashboard-divisions">{initialDivisions.map(({ id, name, description, Icon }) => { const division = divisionMap.get(id); return <article className="dashboard-division" key={id}><Icon size={17} color="#0b8d80" strokeWidth={1.8} /><h3>{division?.name || name}</h3><p>{description}</p></article>; })}</div>
      <section className="empty-state"><h3>Operational totals appear as records are entered</h3><p>No sample sales, balances or stock values are shown. The current workspace state comes from saved business records.</p></section>
    </section>
  </div>;
}
