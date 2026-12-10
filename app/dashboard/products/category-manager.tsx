'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';

type Props = { categories: string[]; inactiveCategories: string[]; revision: number };
type CategoryResponse = { categories?: string[]; inactiveCategories?: string[]; revision?: number; error?: string };

export function ProductCategoryManager({ categories: initialCategories, inactiveCategories: initialInactive, revision: initialRevision }: Props) {
  const router = useRouter();
  const [categories, setCategories] = useState(initialCategories), [inactiveCategories, setInactiveCategories] = useState(initialInactive);
  const [revision, setRevision] = useState(initialRevision), [name, setName] = useState(''), [error, setError] = useState('');
  const [notice, setNotice] = useState(''), [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (await save('create', name)) setName('');
  }

  async function save(action: 'create' | 'activate' | 'deactivate', category: string): Promise<boolean> {
    if (busy) return false;
    setBusy(true); setError(''); setNotice('');
    try {
      if (!navigator.onLine) throw new Error('Category changes need an internet connection.');
      const response = await fetch('/api/catalog/categories', {
        method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ eventId: crypto.randomUUID(), expectedRevision: revision, action, category })
      });
      const data = await response.json() as CategoryResponse;
      if (!response.ok) throw new Error(data.error || 'Category changes could not be saved.');
      if (data.categories) setCategories(data.categories);
      setInactiveCategories(data.inactiveCategories || []);
      if (typeof data.revision === 'number') setRevision(data.revision);
      setNotice(action === 'create' ? 'Category added.' : action === 'activate' ? 'Category activated.' : 'Category deactivated. Existing products keep this category.');
      router.refresh();
      return true;
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Category changes could not be saved.'); return false; }
    finally { setBusy(false); }
  }

  return <section className="form-panel">
    <div className="form-panel-head"><div><h3>Product categories</h3><p>Add categories or deactivate/reactivate them. Deactivation preserves existing product assignments.</p></div><span>{categories.filter(category => !inactiveCategories.includes(category)).length} active</span></div>
    <form className="entity-form" onSubmit={submit}>
      <label>New category<input value={name} onChange={event => setName(event.target.value)} required maxLength={80}/></label>
      <button className="primary-link form-submit" disabled={busy}>{busy ? 'Saving…' : 'Add category'}</button>
      {error && <p className="form-error full-field" role="alert">{error}</p>}
      {notice && <p className="sync-notice full-field" role="status">{notice}</p>}
    </form>
    <div className="table-wrap"><table><thead><tr><th>Category</th><th>Status</th><th>Action</th></tr></thead><tbody>{categories.map(category => {
      const inactive = inactiveCategories.includes(category);
      return <tr key={category}><td>{category}</td><td>{inactive ? 'Inactive' : 'Active'}</td><td><button type="button" className="text-button" disabled={busy} onClick={() => void save(inactive ? 'activate' : 'deactivate', category)}>{inactive ? 'Activate' : 'Deactivate'}</button></td></tr>;
    })}</tbody></table></div>
  </section>;
}
