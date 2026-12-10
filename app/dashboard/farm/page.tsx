import Link from 'next/link';
import { ChevronLeft } from 'lucide-react';
import { requireUser } from '@/lib/auth/current-user';
import { hasPermission } from '@/lib/auth/permissions';
import { FarmWorkspace } from './farm-workspace';

export const dynamic = 'force-dynamic';

export default async function FishFarmPage() {
  const { user, database } = await requireUser();
  if (!hasPermission(user.role, 'farm.manage')) return <main className="offline-page"><h1>Access denied</h1><p>Your role cannot manage fish farm records.</p><Link href="/dashboard">Back to overview</Link></main>;
  const [batches, events] = await Promise.all([
    database.collection('fish_batches').find({ divisionId: 'fish-farm' }, { projection: { _id: 0, id: 1, batchCode: 1, species: 1, tankLabel: 1, producedQuantity: 1, remainingQuantity: 1, costingStatus: 1, status: 1, occurredAt: 1 }, sort: { occurredAt: -1 }, limit: 200 }).toArray(),
    database.collection('farm_events').find({ divisionId: 'fish-farm' }, { projection: { _id: 0, id: 1, type: 1, batchId: 1, quantity: 1, reason: 1, notes: 1, occurredAt: 1 }, sort: { occurredAt: -1 }, limit: 100 }).toArray()
  ]);
  return <main className="dashboard-shell"><aside className="dashboard-side"><Link className="brand" href="/dashboard"><span className="brand-mark">BW</span><span><b>Blue Water</b><small>AQUARIUM</small></span></Link><p className="side-label">WORKSPACE</p><nav><Link className="side-link" href="/dashboard">Overview</Link><Link className="side-link" href="/dashboard/pos">Shop POS</Link><Link className="side-link" href="/dashboard/inventory">Inventory</Link><Link className="side-link active" href="/dashboard/farm">Fish farm</Link></nav><span className="side-spacer"/><p className="side-label">LKR · ASIA/COLOMBO</p></aside><section className="dashboard-main"><div className="page-back"><Link href="/dashboard"><ChevronLeft size={15}/> Overview</Link></div><header className="dashboard-top"><h1>Fish farm</h1><span className="user-chip">{user.name}</span></header><FarmWorkspace initialBatches={batches.map(row => ({ ...row, id: String(row.id), batchCode: String(row.batchCode), species: String(row.species), tankLabel: String(row.tankLabel || ''), producedQuantity: String(row.producedQuantity), remainingQuantity: String(row.remainingQuantity), costingStatus: String(row.costingStatus), status: String(row.status), occurredAt: new Date(row.occurredAt as Date).toISOString() }))} initialEvents={events.map(row => ({ ...row, id: String(row.id), type: String(row.type), batchId: String(row.batchId), quantity: String(row.quantity), reason: typeof row.reason === 'string' ? row.reason : undefined, notes: String(row.notes || ''), occurredAt: new Date(row.occurredAt as Date).toISOString() }))} userId={user.id}/></section></main>;
}
