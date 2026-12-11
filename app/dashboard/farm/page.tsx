import Link from 'next/link';
import { ChevronLeft } from 'lucide-react';
import { requireUser } from '@/lib/auth/current-user';
import { hasPermission } from '@/lib/auth/permissions';
import { parseOverviewRange } from '@/modules/dashboard/date-range';
import { FarmWorkspace } from './farm-workspace';

export const dynamic = 'force-dynamic';

export default async function FishFarmPage({ searchParams }: { searchParams: Promise<{ from?: string; to?: string; activity?: string }> }) {
  const { user, database } = await requireUser();
  if (!hasPermission(user.role, 'farm.manage')) return <section className="offline-page"><h1>Access denied</h1><p>Your role cannot manage fish farm records.</p><Link href="/dashboard">Back to overview</Link></section>;
  const params = await searchParams;
  const range = params.from || params.to ? parseOverviewRange(params.from || null, params.to || null) : null;
  const activity = params.activity === 'production' || params.activity === 'mortality' ? params.activity : undefined;
  const occurredAt = range ? { occurredAt: { $gte: range.start, $lt: range.endExclusive } } : {};
  const [tanks, batches, events, tankEvents] = await Promise.all([
    database.collection('farm_tanks').find({ divisionId: 'fish-farm' }, { projection: { _id: 0, id: 1, name: 1, type: 1, capacityLitres: 1, currentFishCount: 1, status: 1, location: 1, notes: 1, createdAt: 1 }, sort: { name: 1 }, limit: 300 }).toArray(),
    database.collection('fish_batches').find({ divisionId: 'fish-farm', ...occurredAt }, { projection: { _id: 0, id: 1, batchCode: 1, species: 1, tankId: 1, tankLabel: 1, producedQuantity: 1, remainingQuantity: 1, costingStatus: 1, status: 1, occurredAt: 1 }, sort: { occurredAt: -1 }, limit: 200 }).toArray(),
    database.collection('farm_events').find({ divisionId: 'fish-farm', ...occurredAt, ...(activity ? { type: activity } : {}) }, { projection: { _id: 0, id: 1, type: 1, batchId: 1, tankId: 1, quantity: 1, reason: 1, notes: 1, occurredAt: 1 }, sort: { occurredAt: -1 }, limit: 100 }).toArray(),
    database.collection('farm_tank_events').find({ divisionId: 'fish-farm', ...occurredAt }, { projection: { _id: 0, id: 1, tankId: 1, type: 1, tankName: 1, tankType: 1, capacityLitres: 1, previousStatus: 1, status: 1, location: 1, notes: 1, occurredAt: 1 }, sort: { occurredAt: -1 }, limit: 100 }).toArray()
  ]);
  const initialTanks = tanks.map(row => ({ id: String(row.id), name: String(row.name), type: row.type === 'pond' ? 'pond' as const : 'tank' as const, capacityLitres: String(row.capacityLitres || '0'), currentFishCount: Number(row.currentFishCount || 0), status: row.status === 'maintenance' || row.status === 'inactive' ? row.status : 'active' as const, location: String(row.location || ''), notes: String(row.notes || ''), createdAt: new Date(row.createdAt as Date).toISOString() }));
  const initialBatches = batches.map(row => ({ id: String(row.id), batchCode: String(row.batchCode), species: String(row.species), ...(typeof row.tankId === 'string' ? { tankId: row.tankId } : {}), tankLabel: String(row.tankLabel || ''), producedQuantity: String(row.producedQuantity), remainingQuantity: String(row.remainingQuantity), costingStatus: String(row.costingStatus), status: String(row.status), occurredAt: new Date(row.occurredAt as Date).toISOString() }));
  const initialEvents = events.map(row => ({ id: String(row.id), type: String(row.type), batchId: String(row.batchId), ...(typeof row.tankId === 'string' ? { tankId: row.tankId } : {}), quantity: String(row.quantity), reason: typeof row.reason === 'string' ? row.reason : undefined, notes: String(row.notes || ''), occurredAt: new Date(row.occurredAt as Date).toISOString() }));
  const initialTankEvents = tankEvents.map(row => ({ id: String(row.id), tankId: String(row.tankId), type: String(row.type), tankName: typeof row.tankName === 'string' ? row.tankName : undefined, tankType: typeof row.tankType === 'string' ? row.tankType : undefined, capacityLitres: row.capacityLitres ? String(row.capacityLitres) : undefined, previousStatus: typeof row.previousStatus === 'string' ? row.previousStatus : undefined, status: typeof row.status === 'string' ? row.status : undefined, location: typeof row.location === 'string' ? row.location : undefined, notes: String(row.notes || ''), occurredAt: new Date(row.occurredAt as Date).toISOString() }));
  return <div className="dashboard-shell"><section className="dashboard-main"><div className="page-back"><Link href="/dashboard"><ChevronLeft size={15}/> Overview</Link></div><header className="dashboard-top"><div><h1>Fish farm</h1>{range && <small>Activity: {range.range.from} to {range.range.to}</small>}</div><span className="user-chip">{user.name}</span></header><FarmWorkspace key={JSON.stringify([range?.range, activity])} activity={activity} initialTanks={initialTanks} initialBatches={initialBatches} initialEvents={initialEvents} initialTankEvents={initialTankEvents} userId={user.id}/></section></div>;
}
