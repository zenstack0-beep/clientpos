'use client';

import { useCallback, useEffect, useState } from 'react';
import { cashSessionDeviceHeaders } from '@/lib/offline/sync-client';

type BrowserState = { needsResume: boolean; expectedAssignment: string | null };
export const COUNTER_BROWSER_CHECK = 'bw-counter-browser-check';

export function CounterResume({ sessionId, registerName, userId }: { sessionId: string; registerName: string; userId: string }) {
  const [state, setState] = useState<BrowserState | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const check = useCallback(async (signal?: AbortSignal) => {
    if (!navigator.onLine) return;
    try {
      const response = await fetch(`/api/cash-sessions/resume?sessionId=${encodeURIComponent(sessionId)}`, {
        headers: cashSessionDeviceHeaders(userId), credentials: 'same-origin', cache: 'no-store', signal
      });
      if (response.ok) {
        const result = await response.json() as BrowserState;
        if (!signal?.aborted) setState(result);
        return result;
      }
      if (!signal?.aborted && response.status === 404) setState(null);
    } catch { /* Cash checkout keeps its original server validation on connection failures. */ }
  }, [sessionId, userId]);

  useEffect(() => {
    const controller = new AbortController();
    const refresh = () => { void check(controller.signal); };
    refresh();
    for (const event of ['focus', 'online', COUNTER_BROWSER_CHECK]) window.addEventListener(event, refresh);
    return () => {
      controller.abort();
      for (const event of ['focus', 'online', COUNTER_BROWSER_CHECK]) window.removeEventListener(event, refresh);
    };
  }, [check]);

  async function resume() {
    if (!state?.needsResume || busy) return;
    if (!navigator.onLine) { setError('Connect to the internet to continue your counter.'); return; }
    setBusy(true); setMessage(''); setError('');
    try {
      const response = await fetch('/api/cash-sessions/resume', {
        method: 'POST', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', ...cashSessionDeviceHeaders(userId) },
        body: JSON.stringify({ sessionId, eventId: crypto.randomUUID(), expectedAssignment: state.expectedAssignment })
      });
      const body = await response.json() as { error?: string };
      if (!response.ok) throw new Error(body.error || 'Your counter could not be continued.');
      const refreshed = await check();
      if (!refreshed || refreshed.needsResume) throw new Error('Could not confirm this browser yet. Reopen the POS before taking cash.');
      setMessage(`${registerName} is ready in this browser.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Your counter could not be continued.');
      await check();
    } finally { setBusy(false); }
  }

  if (!state?.needsResume && !message && !error) return null;
  return <div className="sync-notice">
    {state?.needsResume && <>
      <p><strong>{registerName} is open in another browser.</strong> If you have offline sales waiting there, sync them first. Continuing here stops new cash sales on the other browser, without changing your drawer balance.</p>
      <button className="outline-button" type="button" disabled={busy} onClick={() => void resume()}>{busy ? 'Continuing…' : 'Continue counter in this browser'}</button>
    </>}
    {message && <p role="status">{message}</p>}
    {error && <p role="alert">{error}</p>}
  </div>;
}
