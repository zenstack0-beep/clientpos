import { ArrowUpRight, Fish, ShieldCheck, Waves } from 'lucide-react';
import Link from 'next/link';

const divisions = [
  { name: 'Aquarium Shop', description: 'Point of sale, purchasing and shop stock', Icon: Fish },
  { name: 'Fish Farm', description: 'Production, mortality and farm sales', Icon: Waves },
  { name: 'Aquarium Service', description: 'Service jobs and recurring maintenance', Icon: ShieldCheck }
];

export default function HomePage() {
  return <main className="welcome-shell">
    <header className="welcome-header">
      <Link className="brand" href="/" aria-label="Blue Water Aquarium home"><span className="brand-mark">BW</span><span><b>Blue Water</b><small>AQUARIUM</small></span></Link>
      <div className="header-actions"><span className="env-pill"><i />Workspace setup</span><Link className="login-link" href="/login">Sign in</Link></div>
    </header>
    <section className="welcome-hero">
      <div className="hero-copy">
        <p className="eyebrow">BUSINESS MANAGEMENT</p>
        <h1>One clear view of<br /><em>your whole business.</em></h1>
        <p className="hero-subtitle">Shop, farm and service operations together, with records that stay available when the connection drops.</p>
        <Link className="primary-link" href="/setup">Configure workspace <ArrowUpRight size={17} /></Link>
        <p className="setup-note">First-time setup requires an authorized business administrator.</p>
      </div>
      <div className="hero-art" aria-hidden="true"><div className="orb orb-one" /><div className="orb orb-two" /><div className="water-line line-one" /><div className="water-line line-two" /><div className="fish-shape">◁</div><span className="bubble bubble-one" /><span className="bubble bubble-two" /><span className="bubble bubble-three" /><div className="art-caption"><span>01 / 03</span><b>Connected operations</b></div></div>
    </section>
    <section className="division-section" aria-labelledby="division-heading">
      <div className="section-heading"><div><p className="eyebrow">AQUATIC BUSINESS, IN ONE SYSTEM</p><h2 id="division-heading">Three divisions. Shared visibility.</h2></div><span className="division-count">01 — 03</span></div>
      <div className="division-grid">{divisions.map(({ name, description, Icon }, index) => <article className="division-card" key={name}><div className="card-top"><span className="division-index">0{index + 1}</span><Icon size={21} strokeWidth={1.6} /></div><h3>{name}</h3><p>{description}</p><span className="card-rule" /></article>)}</div>
    </section>
    <footer className="welcome-footer"><span>Blue Water Aquarium · LKR · Asia/Colombo</span><span>Offline-first business workspace</span></footer>
  </main>;
}
