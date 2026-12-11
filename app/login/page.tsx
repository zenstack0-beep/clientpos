import { publicWorkspaceStyle, publicWorkspaceViewport } from '../public-workspace-theme';
import Link from 'next/link';
import { Boxes, Fish, Waves } from 'lucide-react';
import { ConnectionStatus } from '@/app/dashboard/connection-status';
import { LoginForm } from './login-form';

const modules = [
  { label: 'Shop operations', Icon: Fish },
  { label: 'Inventory control', Icon: Boxes },
  { label: 'Farm & service', Icon: Waves }
];

export const dynamic = 'force-dynamic';

export const generateViewport = publicWorkspaceViewport;

export default async function LoginPage() {
  return <main className="erp-access-shell" style={await publicWorkspaceStyle()}>
    <aside className="erp-access-rail">
      <Link className="erp-brand" href="/" aria-label="Blue Water Aquarium home"><span className="brand-mark">BW</span><span><b>Blue Water</b><small>AQUARIUM ERP</small></span></Link>
      <div className="erp-access-intro"><p className="eyebrow">BUSINESS OPERATIONS</p><h2>One workspace for the whole aquarium business.</h2><p>Shop, fish farm and service operations in one connected ERP.</p></div>
      <div className="erp-access-modules">{modules.map(({ label, Icon }) => <div key={label}><span><Icon size={16}/></span><b>{label}</b><i aria-hidden="true">Available in workspace</i></div>)}</div>
      <footer>Blue Water Aquarium <span>·</span> LKR <span>·</span> Asia/Colombo</footer>
    </aside>
    <section className="erp-access-content">
      <header className="erp-access-toolbar"><div><b>Blue Water Aquarium</b><span>Business workspace</span></div><ConnectionStatus/></header>
      <div className="erp-access-center"><section className="auth-card erp-login-card"><p className="eyebrow">SECURE WORKSPACE</p><h1>Welcome back</h1><p className="auth-lede">Sign in to continue to your business workspace.</p><LoginForm/><p className="auth-foot">Need the first administrator setup? <Link href="/setup">Configure workspace</Link></p></section></div>
      <footer className="erp-access-mobile-foot">Blue Water Aquarium · LKR · Asia/Colombo</footer>
    </section>
  </main>;
}
