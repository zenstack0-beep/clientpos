import Link from 'next/link';

export default function OfflinePage() {
  return <main className="offline-page">
    <div className="brand-mark" aria-hidden="true">BW</div>
    <p className="eyebrow">BLUE WATER AQUARIUM</p>
    <h1>You’re offline</h1>
    <p>Your saved workspace will be available here. Reconnect to sync pending changes.</p>
    <Link href="/">Try again</Link>
  </main>;
}
