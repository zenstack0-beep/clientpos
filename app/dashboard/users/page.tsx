import styles from './staff-access.module.css';
import Link from 'next/link';
import { ChevronLeft, ShieldCheck } from 'lucide-react';
import { requireUser } from '@/lib/auth/current-user';
import { hasPermission } from '@/lib/auth/permissions';
import { UserAdmin, type ManagedUser } from './user-admin';
import { DeviceAdmin, type ManagedDevice } from './device-admin';
import type { SyncDeviceRecord } from '@/modules/synchronization/devices';

import { pagination } from '@/lib/pagination';
import { ListPagination } from '../list-pagination';

export const dynamic = 'force-dynamic';

export default async function UserAdministrationPage({ searchParams }: { searchParams: Promise<{ page?: string; devicePage?: string }> }) {
  const { user, database } = await requireUser();
  if (!hasPermission(user.role, 'users.manage')) return <section className="offline-page"><h1>Access denied</h1><p>Your role cannot manage staff accounts.</p><Link href="/dashboard">Back to overview</Link></section>;
  const params = await searchParams;
  const staffRecords = database.collection<ManagedUser>('users');
  const deviceRecords = database.collection<SyncDeviceRecord>('sync_devices');
  const [staffCount, deviceCount] = await Promise.all([staffRecords.countDocuments({}), deviceRecords.countDocuments({})]);
  const paging = pagination(params.page, staffCount);
  const devicePaging = pagination(params.devicePage, deviceCount);
  const [users, devices] = await Promise.all([
    staffRecords.find({}, {
      projection: { _id: 0, id: 1, name: 1, username: 1, role: 1, active: 1, createdAt: 1 }, sort: { name: 1, _id: 1 }, skip: paging.offset, limit: paging.pageSize
    }).toArray(),
    deviceRecords.find({}, { projection: { _id: 1, userId: 1, label: 1, active: 1, registeredAt: 1, lastSeenAt: 1 }, sort: { lastSeenAt: -1, _id: -1 }, skip: devicePaging.offset, limit: devicePaging.pageSize }).toArray(),
  ]);
  const deviceUserIds = [...new Set(devices.map(device => device.userId))];
  const allUsers = deviceUserIds.length ? await staffRecords.find({ id: { $in: deviceUserIds } }, { projection: { _id: 0, id: 1, name: 1, username: 1 } }).toArray() : [];
  const usersById = new Map(allUsers.map(row => [row.id, { id: row.id, name: row.name, username: row.username }]));
  const managedDevices: ManagedDevice[] = devices.map(device => ({ id: device._id, label: device.label, active: device.active, registeredAt: device.registeredAt, lastSeenAt: device.lastSeenAt, user: usersById.get(device.userId) || null }));
  return <div className="dashboard-shell"><section className={`dashboard-main ${styles.workspace}`}><div className="page-back"><Link href="/dashboard"><ChevronLeft size={15}/> Overview</Link></div><header className="dashboard-top"><h1>Staff access</h1><span className="user-chip">{user.name} · Owner</span></header><div className="module-intro"><div className="module-icon"><ShieldCheck size={20}/></div><div><p className="eyebrow">OWNER ADMINISTRATION</p><h2>Staff accounts</h2><p>Create accounts, assign a built-in role, and revoke access. Role changes and disabling an account invalidate its existing sessions.</p></div></div><UserAdmin key={paging.page} initialUsers={users} currentUserId={user.id}/><ListPagination pathname="/dashboard/users" params={params} paging={paging} label="Staff"/><section id="registered-devices"><DeviceAdmin key={devicePaging.page} initialDevices={managedDevices}/><ListPagination pathname="/dashboard/users" params={params} paging={devicePaging} pageKey="devicePage" anchor="registered-devices" label="Devices"/></section></section></div>;
}
