import Link from 'next/link';
import { publicWorkspaceStyle } from '../public-workspace-theme';
import { LoginForm } from './login-form';
import styles from './public-sign-in.module.css';

export async function PublicSignIn() {
  return <main className={`auth-shell ${styles.shell}`} style={await publicWorkspaceStyle()}>
    <section className={`auth-card ${styles.card}`} aria-labelledby="sign-in-title">
      <header className={styles.heading}>
        <span className="brand-mark" aria-hidden="true">BW</span>
        <h1 id="sign-in-title">Blue Water Aquarium</h1>
        <p className="auth-lede">Sign in to continue.</p>
      </header>
      <LoginForm />
      <footer className={`auth-foot ${styles.footer}`}><Link href="/offline">Work offline</Link></footer>
    </section>
  </main>;
}
