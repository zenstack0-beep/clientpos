import { publicWorkspaceStyle, publicWorkspaceViewport } from './public-workspace-theme';
import Link from 'next/link';
import { ArrowRight, Boxes, CalendarDays, Fish, ShoppingCart, Waves } from 'lucide-react';
import { ConnectionStatus } from './dashboard/connection-status';

const modules = [
  { id: '01', title: 'Sales & checkout', detail: 'Shop point of sale and sales history', Icon: ShoppingCart },
  { id: '02', title: 'Inventory & purchasing', detail: 'Catalogue, stock, suppliers and purchasing', Icon: Boxes },
  { id: '03', title: 'Fish farm', detail: 'Production, tanks and farm events', Icon: Fish },
  { id: '04', title: 'Aquarium service', detail: 'Service jobs and maintenance schedule', Icon: CalendarDays }
];

export const dynamic = 'force-dynamic';

export const generateViewport = publicWorkspaceViewport;

export default async function HomePage() {
  return <main className="erp-entry-shell" style={await publicWorkspaceStyle()}>
    <aside className="erp-entry-sidebar">
      <Link className="erp-brand" href="/" aria-label="Blue Water Aquarium home"><span className="brand-mark">BW</span><span><b>Blue Water</b><small>AQUARIUM ERP</small></span></Link>
      <div className="erp-entry-side-copy"><p className="eyebrow">BUSINESS WORKSPACE</p><h1>Blue Water Aquarium</h1><p>Daily operations for the shop, fish farm and service teams.</p></div>
      <div className="erp-entry-division"><span><Fish size={16}/></span><div><b>Aquarium Shop</b><small>Sales · inventory · purchasing</small></div></div>
      <div className="erp-entry-division"><span><Waves size={16}/></span><div><b>Fish Farm</b><small>Production · tanks · costing</small></div></div>
      <footer>Offline-first workspace <i/> LKR · Asia/Colombo</footer>
    </aside>
    <section className="erp-entry-main">
      <header className="erp-entry-toolbar"><div><b>Business workspace</b><span>ERP access</span></div><ConnectionStatus/></header>
      <div className="erp-entry-content">
        <div className="erp-entry-welcome"><div><p className="eyebrow">OPERATIONS CONSOLE</p><h2>Welcome to your workspace</h2><p>Sign in to view live records, complete transactions and manage day-to-day work.</p></div><div className="erp-entry-actions"><Link className="primary-link" href="/login">Sign in <ArrowRight size={15}/></Link><Link className="erp-entry-offline" href="/offline">Open offline workspace</Link></div></div>
        <section className="erp-entry-modules"><header><div><p className="eyebrow">WORKSPACE MODULES</p><h3>Connected operations</h3></div><span>04 MODULES</span></header><div className="erp-entry-module-grid">{modules.map(({ id, title, detail, Icon }) => <article className="erp-entry-module" key={id}><div className="erp-entry-module-icon"><Icon size={18}/></div><span>{id}</span><h4>{title}</h4><p>{detail}</p></article>)}</div></section>
        <div className="erp-entry-bottom"><div><span className="erp-entry-status-dot"/><b>Workspace ready</b><span>Cloud records sync to this device when connected.</span></div><Link href="/setup">First-time workspace setup</Link></div>
      </div>
      <footer className="erp-entry-footer">Blue Water Aquarium <i/> Business management system <i/> Asia/Colombo</footer>
    </section>
  </main>;
}
