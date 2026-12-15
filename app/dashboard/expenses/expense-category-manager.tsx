'use client';

import { useId, useRef, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import type { ExpenseCategory, ExpenseDivision } from '@/lib/validation/operating-expenses';
import styles from './expenses.module.css';

type State = { revision: number; categories: ExpenseCategory[] };
type Action = 'create' | 'rename' | 'archive' | 'restore';

export function ExpenseCategoryManager({ division, divisionName, initial }: { division: ExpenseDivision; divisionName: string; initial: State }) {
  const router = useRouter();
  const panelId = useId();
  const nameField = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [state, setState] = useState(initial);
  const [edit, setEdit] = useState<ExpenseCategory | null>(null);
  const [remove, setRemove] = useState<string>();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error?: boolean }>();

  async function save(action: Action, categoryId: string, label?: string) {
    if (busy) return;
    setBusy(true); setNotice(undefined);
    try {
      const response = await fetch('/api/expenses/categories', {
        method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ divisionId: division, expectedRevision: state.revision, action, categoryId, ...(label && { label }) })
      });
      const result = await response.json() as State & { error?: string };
      if (!response.ok) throw new Error(result.error || 'Could not save category.');
      setState(result); setEdit(null); setRemove(undefined); setName('');
      setNotice({ text: action === 'archive' ? 'Removed from new expenses. Existing records are unchanged.' : 'Expense categories updated.' });
      router.refresh();
    } catch (error) {
      setNotice({ text: error instanceof Error ? error.message : 'Could not save category.', error: true });
    } finally { setBusy(false); }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const label = name.trim();
    if (!label) return;
    void save(edit ? 'rename' : 'create', edit?.id ?? 'custom-' + crypto.randomUUID().replaceAll('-', ''), label);
  }

  return <section className="form-panel">
    <button type="button" className="outline-button" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen(value => !value)}>Manage expense categories · {divisionName}</button>
    <div id={panelId} hidden={!open}>
    <p className={styles.muted}>Changes apply only to this division. Deleting a category hides it from new entries, without deleting past expenses.</p>
    <form className={styles.filters} onSubmit={submit}>
      <label>{edit ? 'Edit category name' : 'New category name'}<input ref={nameField} required maxLength={80} disabled={busy} value={name} onChange={event => setName(event.target.value)}/></label>
      <div className={styles.actions}>
        <button type="submit" className="primary-button" disabled={busy}>{edit ? 'Save name' : 'Add category'}</button>
        {edit && <button type="button" className="outline-button" disabled={busy} onClick={() => { setEdit(null); setName(''); }}>Cancel</button>}
      </div>
    </form>
    {notice && <p className={notice.error ? 'form-error' : 'form-success'} role={notice.error ? 'alert' : 'status'}>{notice.text}</p>}
    <div className={styles.tableWrap}><table className={styles.table}>
      <thead><tr><th scope="col">Category</th><th scope="col">Status</th><th scope="col">Actions</th></tr></thead>
      <tbody>{state.categories.map(row => <tr key={row.id}><td>{row.label}</td><td>{row.archived ? 'Removed' : 'Active'}</td>
        <td><div className={styles.actions}>
          {remove === row.id ? <>
            <button type="button" className="outline-button" disabled={busy} onClick={() => void save('archive', row.id)}>Confirm delete</button>
            <button type="button" className="outline-button" disabled={busy} onClick={() => setRemove(undefined)}>Cancel</button>
          </> : <>
            <button type="button" className="outline-button" disabled={busy} onClick={() => { setEdit(row); setRemove(undefined); setName(row.label); nameField.current?.focus(); }}>Edit</button>
            <button type="button" className="outline-button" disabled={busy} onClick={() => row.archived ? void save('restore', row.id) : setRemove(row.id)}>{row.archived ? 'Restore' : 'Delete'}</button>
          </>}
        </div></td></tr>)}</tbody>
    </table></div>
    </div>
  </section>;
}
