'use client';

import { useState, type FormEvent } from 'react';

export type ManagedUser = { id: string; name: string; username: string; role: string; active: boolean; createdAt: Date | string };
const roleNames: Record<string, string> = {
  owner: 'Owner', manager: 'Manager', cashier: 'Cashier', farm_operator: 'Farm operator',
  service_technician: 'Service technician', accountant: 'Accountant'
};

export function UserAdmin({ initialUsers, currentUserId }: { initialUsers: ManagedUser[]; currentUserId: string }) {
  const [users, setUsers] = useState(initialUsers);
  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState('manager');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function createUser(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true); setError(''); setNotice('');
    try {
      const response = await fetch('/api/admin/users', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, username, password, role }) });
      const result = await response.json() as { error?: string; user?: ManagedUser };
      if (!response.ok || !result.user) throw new Error(result.error || 'Could not create this account.');
      setUsers(current => [...current, result.user!].sort((a, b) => a.name.localeCompare(b.name)));
      setName(''); setUsername(''); setPassword(''); setRole('manager');
      setNotice(`Created account for ${result.user.name}.`);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not create this account.'); }
    finally { setBusy(false); }
  }

  async function updateUser(user: ManagedUser, update: { active?: boolean; role?: string }) {
    setBusy(true); setError(''); setNotice('');
    try {
      const response = await fetch(`/api/admin/users/${encodeURIComponent(user.id)}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(update) });
      const result = await response.json() as { error?: string; user?: ManagedUser };
      if (!response.ok || !result.user) throw new Error(result.error || 'Could not update this account.');
      setUsers(current => current.map(row => row.id === user.id ? result.user! : row));
      setNotice(`${result.user.name}'s access was updated. Their previous sessions were revoked.`);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not update this account.'); }
    finally { setBusy(false); }
  }

  return <>
    <section className="form-panel">
      <div className="form-panel-head"><div><h3>Create staff account</h3><p>Set the initial password and role. Passwords are never shown after the account is created.</p></div></div>
      <form className="entity-form user-create-form" onSubmit={createUser}>
        <label>Name<input value={name} onChange={event => setName(event.target.value)} maxLength={120} autoComplete="off" required /></label>
        <label>Username or email<input value={username} onChange={event => setUsername(event.target.value)} minLength={3} maxLength={254} pattern="[A-Za-z0-9._+-]+(@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+)?" autoComplete="off" required /></label>
        <label>Role<select value={role} onChange={event => setRole(event.target.value)}>{Object.entries(roleNames).map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></label>
        <label>Initial password<input type="password" value={password} onChange={event => setPassword(event.target.value)} minLength={12} maxLength={256} autoComplete="new-password" required /><small>At least 12 characters. Share it with the staff member through a secure channel.</small></label>
        <div className="full-field user-create-actions"><button className="form-submit" disabled={busy}>{busy ? 'Saving…' : 'Create staff account'}</button></div>
      </form>
    </section>
    {error && <p className="form-error" role="alert">{error}</p>}
    {notice && <p className="user-notice" role="status">{notice}</p>}
    <div className="table-wrap user-table" role="region" aria-label="Staff accounts" tabIndex={0}><table><thead><tr><th>Staff member</th><th>Username</th><th>Role</th><th>Status</th><th>Access</th></tr></thead><tbody>{users.map(user => <tr key={user.id}>
      <td><b>{user.name}</b>{user.id === currentUserId && <small>Current account</small>}</td><td>{user.username}</td>
      <td><select className="user-role-select" aria-label={`Role for ${user.name}`} value={user.role} disabled={busy || user.id === currentUserId} onChange={event => void updateUser(user, { role: event.target.value })}>{Object.entries(roleNames).map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></td>
      <td><span className={user.active ? 'user-status-active' : 'user-status-inactive'}>{user.active ? 'Active' : 'Disabled'}</span></td>
      <td>{user.id === currentUserId ? <span className="user-self-label">Managed by another owner</span> : <button className="outline-button user-toggle" disabled={busy} onClick={() => void updateUser(user, { active: !user.active })}>{user.active ? 'Disable' : 'Enable'}</button>}</td>
    </tr>)}</tbody></table>{users.length === 0 && <p className="table-empty">No staff accounts found.</p>}</div>
  </>;
}
