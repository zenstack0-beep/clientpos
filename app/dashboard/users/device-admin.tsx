'use client';

import { useState } from 'react';

export type ManagedDevice = { id: string; label: string; active: boolean; registeredAt: Date | string; lastSeenAt: Date | string; user: { id: string; name: string; username: string } | null };

function displayDate(value: Date | string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Unknown' : date.toLocaleString();
}

export function DeviceAdmin({ initialDevices }: { initialDevices: ManagedDevice[] }) {
  const [devices, setDevices] = useState(initialDevices);
  const [busyId, setBusyId] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function updateDevice(device: ManagedDevice) {
    setBusyId(device.id); setError(''); setNotice('');
    try {
      const response = await fetch(`/api/admin/devices/${encodeURIComponent(device.id)}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ active: !device.active }) });
      const result = await response.json() as { error?: string; device?: { id: string; active: boolean } };
      if (!response.ok || !result.device) throw new Error(result.error || 'Could not update device access.');
      setDevices(current => current.map(row => row.id === device.id ? { ...row, active: result.device!.active } : row));
      setNotice(result.device.active ? 'Device sync access restored.' : 'Device sync access revoked.');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not update device access.'); }
    finally { setBusyId(''); }
  }

  return <section className="form-panel device-admin-panel">
    <div className="form-panel-head"><div><h3>Registered devices</h3><p>Devices are registered after a staff member signs in and starts synchronization. Revoke a lost or shared browser from here.</p></div></div>
    {error && <p className="form-error" role="alert">{error}</p>}{notice && <p className="user-notice" role="status">{notice}</p>}
    <div className="table-wrap user-table" role="region" aria-label="Registered devices" tabIndex={0}><table><thead><tr><th>Device</th><th>Account</th><th>Registered</th><th>Last sync check</th><th>Access</th><th>Action</th></tr></thead><tbody>{devices.map(device => <tr key={device.id}>
      <td><b>{device.label || 'Browser device'}</b><small>{device.id.slice(0, 8)}…{device.id.slice(-4)}</small></td>
      <td>{device.user ? <><b>{device.user.name}</b><small>{device.user.username}</small></> : 'Account unavailable'}</td>
      <td>{displayDate(device.registeredAt)}</td><td>{displayDate(device.lastSeenAt)}</td>
      <td><span className={device.active ? 'user-status-active' : 'user-status-inactive'}>{device.active ? 'Enabled' : 'Revoked'}</span></td>
      <td><button className="outline-button user-toggle" disabled={Boolean(busyId) || !device.user} onClick={() => void updateDevice(device)}>{busyId === device.id ? 'Saving…' : device.active ? 'Revoke' : 'Restore'}</button></td>
    </tr>)}</tbody></table>{devices.length === 0 && <p className="table-empty">No devices have registered yet.</p>}</div>
    <p className="device-admin-note">Revocation blocks future cloud sync. A browser that is already offline may still display its locally stored records until it reconnects or its local browser data is cleared.</p>
  </section>;
}
