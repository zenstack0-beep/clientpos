import { publicWorkspaceStyle, publicWorkspaceViewport } from '../public-workspace-theme';
import { SetupForm } from './setup-form';
import Link from 'next/link';
import { getDatabase } from '@/lib/database/client';
import { hasExistingWorkspaceData } from '@/lib/auth/initial-workspace';

export const dynamic = 'force-dynamic';

export const generateViewport = publicWorkspaceViewport;

export default async function SetupPage() {
  const enabled = Boolean(process.env.INITIAL_ADMIN_SETUP_TOKEN && process.env.INITIAL_ADMIN_SETUP_TOKEN.length >= 32 && process.env.AUTH_SECRET && process.env.AUTH_SECRET.length >= 32 && process.env.MONGODB_URI && process.env.MONGODB_DATABASE);
  const state = !enabled ? 'disabled' : await getDatabase().then(hasExistingWorkspaceData)
    .then(existing => existing ? 'configured' : 'new', () => 'unavailable');
  return <main className="auth-shell" style={await publicWorkspaceStyle()}>
    <Link className="brand auth-brand" href="/"><span className="brand-mark">BW</span><span><b>Blue Water</b><small>AQUARIUM</small></span></Link>
    <section className="auth-card">
      <h1>{state === 'new' ? 'Set up Blue Water Aquarium' : 'Blue Water Aquarium'}</h1>
      {state === 'new' ? <><p className="auth-lede">Create the first owner account and configure the business. Do this only once.</p><SetupForm /></>
        : <p className="auth-lede">{state === 'configured' ? 'The system has already been set up. Sign in with your existing account.' : 'First-time setup is unavailable. If this is a new installation, contact the system administrator.'}</p>}
      <p className="auth-foot"><Link href="/login">Sign in</Link></p>
    </section>
  </main>;
}
