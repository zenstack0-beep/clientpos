import Link from 'next/link';
import { ChevronLeft, ShieldCheck } from 'lucide-react';
import { requireUser } from '@/lib/auth/current-user';
import { hasPermission } from '@/lib/auth/permissions';
import { UserAdmin, type ManagedUser } from './user-admin';
import { DeviceAdmin, type ManagedDevice } from './device-admin';
import type { SyncDeviceRecord } from '@/modules/synchronization/devices';

export const dynamic = 'force-dynamic';

export default async function UserAdministrationPage() {
  const { user, database } = await requireUser();
  if (!hasPermission(user.role, 'users.manage')) return <main className="offline-page"><h1>Access denied</h1><p>Your role cannot manage staff accounts.</p><Link href="/dashboard">Back to overview</Link></main>;
  const [users, devices, allUsers] = await Promise.all([
    database.collection<ManagedUser>('users').find({}, {
      projection: { _id: 0, id: 1, name: 1, username: 1, role: 1, active: 1, createdAt: 1 }, sort: { name: 1 }, limit: 500
    }).toArray(),
    database.collection<SyncDeviceRecord>('sync_devices').find({}, { projection: { _id: 1, userId: 1, label: 1, active: 1, registeredAt: 1, lastSeenAt: 1 }, sort: { lastSeenAt: -1 }, limit: 500 }).toArray(),
    database.collection('users').find({}, { projection: { _id: 0, id: 1, name: 1, username: 1 }, limit: 500 }).toArray()
  ]);
  const usersById = new Map(allUsers.map(row => [row.id, { id: row.id, name: row.name, username: row.username }]));
  const managedDevices: ManagedDevice[] = devices.map(device => ({ id: device._id, label: device.label, active: device.active, registeredAt: device.registeredAt, lastSeenAt: device.lastSeenAt, user: usersById.get(device.userId) || null }));
  return <main className="dashboard-shell"><aside className="dashboard-side"><Link className="brand" href="/dashboard"><span className="brand-mark">BW</span><span><b>Blue Water</b><small>AQUARIUM</small></span></Link><p className="side-label">WORKSPACE</p><nav><Link className="side-link" href="/dashboard">Overview</Link><Link className="side-link" href="/dashboard/pos">Shop POS</Link><Link className="side-link" href="/dashboard/sales">Sales history</Link><Link className="side-link" href="/dashboard/inventory">Inventory</Link><Link className="side-link" href="/dashboard/products">Products</Link><Link className="side-link" href="/dashboard/customers">Customers</Link><Link className="side-link" href="/dashboard/suppliers">Suppliers</Link><Link className="side-link" href="/dashboard/purchases">Purchases</Link><Link className="side-link active" href="/dashboard/users">Staff access</Link></nav><span className="side-spacer"/><p className="side-label">LKR · ASIA/COLOMBO</p></aside><section className="dashboard-main"><div className="page-back"><Link href="/dashboard"><ChevronLeft size={15}/> Overview</Link></div><header className="dashboard-top"><h1>Staff access</h1><span className="user-chip">{user.name} · Owner</span></header><div className="module-intro"><div className="module-icon"><ShieldCheck size={20}/></div><div><p className="eyebrow">OWNER ADMINISTRATION</p><h2>Staff accounts</h2><p>Create accounts, assign a built-in role, and revoke access. Role changes and disabling an account invalidate its existing sessions.</p></div></div><UserAdmin initialUsers={users} currentUserId={user.id}/><DeviceAdmin initialDevices={managedDevices}/></section></main>;
}
