'use client';

import { useRouter } from 'next/navigation';
import { useRef, useState, useSyncExternalStore, type FormEvent } from 'react';
import styles from './fuel-expenses.module.css';

const subscribe = () => () => undefined;
const hydrated = () => true;
const serverRendered = () => false;

export function FuelExpenseForm({ today }: { today: string }) {
  const router = useRouter();
  const ready = useSyncExternalStore(subscribe, hydrated, serverRendered);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error?: boolean }>();
  const inFlight = useRef(false);
  const previous = useRef<{ key: string; eventId: string; uncertain: boolean } | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current) return;
    if (!navigator.onLine) {
      setMessage({ text: 'An internet connection is required. Nothing was saved.', error: true });
      return;
    }

    const form = event.currentTarget;
    const fields = new FormData(form);
    const field = (name: string) => String(fields.get(name) ?? '').trim();
    const litres = field('litres');
    const draft = {
      refuelDate: field('refuelDate'), vehicle: field('vehicle'), amount: field('amount'),
      ...(litres ? { litres } : {}), reference: field('reference'), notes: field('notes')
    };
    const key = JSON.stringify(draft);
    if (previous.current?.uncertain && previous.current.key !== key) {
      setMessage({ text: 'The previous save may have reached the server. Retry with the original fields, or review the log before starting another entry.', error: true });
      return;
    }
    const attempt = previous.current?.key === key ? previous.current : { key, eventId: crypto.randomUUID(), uncertain: false };
    previous.current = attempt;
    inFlight.current = true;
    setBusy(true);
    setMessage(undefined);
    try {
      const result = await fetch('/api/service/fuel', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin',
        body: JSON.stringify({ ...draft, eventId: attempt.eventId })
      });
      if (!result.ok) {
        if (result.status >= 500) attempt.uncertain = true;
        const body = await result.json().catch(() => null);
        setMessage({ text: body?.error || 'Diesel expense was not confirmed. Check the diesel log before retrying.', error: true });
        return;
      }
      previous.current = null;
      form.reset();
      setMessage({ text: 'Diesel expense recorded.' });
      router.refresh();
    } catch {
      attempt.uncertain = true;
      setMessage({ text: 'The connection dropped. Retry with the same fields to confirm the entry without creating a duplicate.', error: true });
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return <section className="form-panel">
    <h2>Record diesel expense</h2>
    <p className={styles.muted}>Record diesel for an Aquarium Service vehicle. Saving logs the expense; it does not post to a cash drawer or bank account.</p>
    <form method="post" onSubmit={submit}>
      <fieldset className={styles.fields} disabled={!ready || busy}>
        <label>Date<input aria-label="Refuel date" name="refuelDate" type="date" required defaultValue={today} max={today}/></label>
        <label>Vehicle registration or name<input name="vehicle" required maxLength={32} placeholder="e.g. AB-1234"/></label>
        <label>Amount (LKR)<input name="amount" type="number" inputMode="decimal" required min="0.01" max="999999999.99" step="0.01"/></label>
        <label>Litres (optional)<input name="litres" type="number" inputMode="decimal" min="0.001" max="99999.999" step="0.001"/></label>
        <label>Receipt or reference (optional)<input name="reference" maxLength={120}/></label>
        <label className={styles.full}>Notes (optional)<textarea name="notes" rows={2} maxLength={300}/></label>
        <div className={styles.full}><button className="primary-button" type="submit">{busy ? 'Saving…' : 'Save diesel expense'}</button></div>
      </fieldset>
    </form>
    {message && <p className={message.error ? 'form-error' : 'form-success'} role={message.error ? 'alert' : 'status'}>{message.text}</p>}
  </section>;
}
