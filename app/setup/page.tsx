import { publicWorkspaceStyle, publicWorkspaceViewport } from '../public-workspace-theme';
import { SetupForm } from './setup-form';
import Link from 'next/link';

export const dynamic = 'force-dynamic';

export const generateViewport = publicWorkspaceViewport;

export default async function SetupPage() {
  const enabled = Boolean(process.env.INITIAL_ADMIN_SETUP_TOKEN && process.env.INITIAL_ADMIN_SETUP_TOKEN.length >= 32 && process.env.AUTH_SECRET && process.env.AUTH_SECRET.length >= 32 && process.env.MONGODB_URI && process.env.MONGODB_DATABASE);
  return <main className="auth-shell" style={await publicWorkspaceStyle()}><Link className="brand auth-brand" href="/"><span className="brand-mark">BW</span><span><b>Blue Water</b><small>AQUARIUM</small></span></Link><section className="auth-card"><p className="eyebrow">INITIAL CONFIGURATION</p><h1>Set up your workspace</h1>{enabled ? <><p className="auth-lede">Create the first owner account and configure your business. This setup is available only until the first owner is created.</p><SetupForm /></> : <><p className="auth-lede">Initial setup is disabled until the administrator configures a one-time setup token and the dedicated Blue Water database.</p><p className="form-error">Workspace configuration is required.</p></>}<p className="auth-foot">Already configured? <Link href="/login">Sign in</Link></p></section></main>;
}
