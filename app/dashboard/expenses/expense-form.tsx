'use client';

import { useRouter } from 'next/navigation';
import { useRef, useState, useSyncExternalStore, type FormEvent } from 'react';
import { useExpenseCategories } from './expense-category-provider';
import type { ExpenseDivision } from '@/lib/validation/operating-expenses';
import styles from './expenses.module.css';

const subscribe = () => () => undefined;
const hydrated = () => true;
const serverRendered = () => false;

export function ExpenseForm({ division, today }: { division: ExpenseDivision; today: string }) {
  const router = useRouter();
  const { catalogue } = useExpenseCategories();
  const categories = catalogue.categories.filter(item => !item.archived);
  const ready = useSyncExternalStore(subscribe, hydrated, serverRendered);
  const [categoryId, setCategoryId] = useState('');
  const category = categories.find(row => row.id === categoryId);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error?: boolean }>();
  const inFlight = useRef(false);
  const previous = useRef<{ key: string; eventId: string; uncertain: boolean } | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current) return;
    if (!navigator.onLine) {
      setMessage({ text: 'Connect to the internet to save. Nothing was recorded.', error: true });
      return;
    }
    const form = event.currentTarget;
    const fields = new FormData(form);
    const field = (name: string) => String(fields.get(name) ?? '').trim();
    const draft = {
      divisionId: division, categoryId: field('categoryId'), subcategoryId: field('subcategoryId'),
      expenseDate: field('expenseDate'), amount: field('amount'), reference: field('reference'), notes: field('notes'),
      notInPurchases: fields.has('notInPurchases')
    };
    const key = JSON.stringify(draft);

    if (previous.current?.uncertain && previous.current.key !== key) {
      setMessage({ text: 'The previous save might have reached the server. Retry with the original details or check expense history before entering a different expense.', error: true });
      return;
    }
    const attempt = previous.current?.key === key ? previous.current : { key, eventId: crypto.randomUUID(), uncertain: false };
    previous.current = attempt;
    inFlight.current = true;
    setBusy(true);
    setMessage(undefined);

    try {
      const response = await fetch('/api/expenses', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin',
        body: JSON.stringify({ ...draft, eventId: attempt.eventId })
      });
      if (!response.ok) {
        if (response.status >= 500) attempt.uncertain = true;
        const body = await response.json().catch(() => null);
        setMessage({ text: body?.error || 'Could not confirm the expense.', error: true });
        return;
      }
      previous.current = null;
      form.reset();
      setCategoryId('');
      setMessage({ text: 'Expense recorded.' });
      router.refresh();
    } catch {
      attempt.uncertain = true;
      setMessage({ text: 'The connection dropped. Retry with the same details to confirm without saving it twice.', error: true });
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return <section className="form-panel">
    <h2>Record an expense</h2>
    <p className={styles.muted}>Only record costs that are not already in a linked register. Saving does not send a payment or post to cash, bank, or accounting.</p>
    <form method="post" onSubmit={submit}>
      <fieldset className={styles.fields} disabled={!ready || busy}>
        <label>Category<select name="categoryId" required value={category?.id ?? ''} onChange={event => setCategoryId(event.target.value)}>
          <option value="">Choose a category</option>{categories.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
        </select></label>
        {category?.subcategories && <label>Subcategory<select key={category.id} name="subcategoryId" required defaultValue="">
          <option value="">Choose a subcategory</option>{category.subcategories.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
        </select></label>}
        <label>Date<input name="expenseDate" type="date" required max={today} defaultValue={today}/></label>
        <label>Amount (LKR)<input name="amount" type="number" inputMode="decimal" required min="0.01" max="999999999.99" step="0.01"/></label>
        <label>Receipt or reference (optional)<input name="reference" maxLength={120}/></label>
        <label className={styles.full}>Notes (optional)<textarea name="notes" rows={2} maxLength={300}/></label>
        {category?.purchaseWarning && <label className={styles.check}><input name="notInPurchases" type="checkbox" required/>
          <span>I confirm this cost is not already entered in Purchases.</span></label>}
        <div className={styles.full}><button className="primary-button" type="submit">{busy ? 'Saving…' : 'Save expense'}</button></div>
      </fieldset>
    </form>
    {message && <p className={message.error ? 'form-error' : 'form-success'} role={message.error ? 'alert' : 'status'}>{message.text}</p>}
  </section>;
}
