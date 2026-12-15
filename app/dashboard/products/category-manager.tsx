'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import type { ProductBrand } from '@/lib/catalog/product-brands';
import type { ProductTypeOption } from '@/lib/catalog/product-types';
import styles from './catalog-manager.module.css';

type Props = { categories: string[]; inactiveCategories: string[]; productTypes: ProductTypeOption[]; productBrands: ProductBrand[]; revision: number };
type Reply = Props & { error?: string };
type Action = 'create' | 'rename' | 'activate' | 'deactivate';
type Kind = 'category' | 'type' | 'brand';

export function ProductCategoryManager(initial: Props) {
  const router = useRouter();
  const [state, setState] = useState(initial);
  const [kind, setKind] = useState<Kind>('category');
  const [name, setName] = useState('');
  const [editing, setEditing] = useState<string>();
  const [removing, setRemoving] = useState<string>();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const singular = kind;
  const options = kind === 'type' ? state.productTypes : kind === 'brand' ? state.productBrands : state.categories.map(label => ({ id: label, label, inactive: state.inactiveCategories.includes(label) }));

  async function save(action: Action, id: string, label?: string) {
    if (busy) return;
    setBusy(true); setError(''); setNotice('');
    try {
      if (!navigator.onLine) throw new Error('Connect to the internet to manage catalogue options.');
      const response = await fetch('/api/catalog/categories', {
        method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ eventId: crypto.randomUUID(), expectedRevision: state.revision, kind, action, category: id, ...(label ? { label } : {}) })
      });
      const data = await response.json() as Reply;
      if (!response.ok) throw new Error(data.error || 'Catalogue change could not be saved.');
      setState({ ...data, productBrands: data.productBrands ?? state.productBrands }); setEditing(undefined); setRemoving(undefined); setName('');
      setNotice(action === 'deactivate' ? 'Removed from new product choices. Existing assignments are kept.' : 'Catalogue updated.');
      router.refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Catalogue change could not be saved.'); }
    finally { setBusy(false); }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const label = name.trim();
    if (!label) return;
    if (editing) void save('rename', editing, label);
    else if (kind === 'category') void save('create', label);
    else void save('create', 'custom-' + crypto.randomUUID(), label);
  }

  return <section className="form-panel">
    <div className="form-panel-head"><div><h3>Catalogue setup</h3><p>Manage the categories, types and brands used in product forms and CSV imports.</p></div></div>
    <div className={styles.actions} aria-label="Catalogue sections">
      {(['category','type','brand'] as const).map(value => <button key={value} type="button" aria-pressed={kind === value} className={kind === value ? 'primary-link' : 'outline-button'} disabled={busy} onClick={() => { setKind(value); setEditing(undefined); setRemoving(undefined); setName(''); setError(''); setNotice(''); }}>{value === 'category' ? 'Product categories' : value === 'type' ? 'Product types' : 'Brands'}</button>)}
    </div>
    <form className="entity-form" onSubmit={submit}>
      <label>{editing ? 'Edit' : 'New'} {singular}<input value={name} onChange={event => setName(event.target.value)} required maxLength={kind === 'brand' ? 120 : 80}/></label>
      <div className={styles.actions}><button className="primary-link" disabled={busy}>{busy ? 'Saving…' : editing ? 'Save changes' : 'Add ' + singular}</button>
      {editing && <button type="button" className="outline-button" disabled={busy} onClick={() => { setEditing(undefined); setName(''); }}>Cancel</button>}</div>
      {error && <p className="form-error full-field" role="alert">{error}</p>}
      {notice && <p className="sync-notice full-field" role="status">{notice}</p>}
    </form>
    <div className="table-wrap"><table><thead><tr><th>Name</th>{kind === 'type' && <th>CSV type ID</th>}<th>Status</th><th>Actions</th></tr></thead>
      <tbody>{options.map(option => <tr key={option.id}>
        <td>{option.label}</td>{kind === 'type' && <td>{option.id}</td>}
        <td><span className={option.inactive ? styles.inactive : styles.active}>{option.inactive ? 'Inactive' : 'Active'}</span></td>
        <td><div className={styles.actions}>
          {removing === option.id ? <><span>Remove from new product choices?</span><button type="button" className="outline-button" disabled={busy} onClick={() => void save('deactivate', option.id)}>Confirm delete</button><button type="button" className="outline-button" disabled={busy} onClick={() => setRemoving(undefined)}>Cancel</button></> : <>
          <button type="button" className="outline-button" disabled={busy} onClick={() => { setEditing(option.id); setName(option.label); setRemoving(undefined); }}>Edit</button>
          <button type="button" className="outline-button" disabled={busy} onClick={() => option.inactive ? void save('activate', option.id) : setRemoving(option.id)}>{option.inactive ? 'Restore' : 'Delete'}</button></>}
        </div></td></tr>)}</tbody>
    </table></div>
  </section>;
}
