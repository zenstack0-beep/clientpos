import { LoginForm } from './login-form';
import Link from 'next/link';

export default function LoginPage() {
  return <main className="auth-shell"><Link className="brand auth-brand" href="/"><span className="brand-mark">BW</span><span><b>Blue Water</b><small>AQUARIUM</small></span></Link><section className="auth-card"><p className="eyebrow">SECURE WORKSPACE</p><h1>Welcome back</h1><p className="auth-lede">Sign in to continue to your business workspace.</p><LoginForm /><p className="auth-foot">Need the first administrator setup? <Link href="/setup">Configure workspace</Link></p></section></main>;
}
