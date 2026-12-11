import { createHash, randomUUID } from 'node:crypto';
import { Decimal128, type ClientSession, type Db } from 'mongodb';
import { hasPermission } from '@/lib/auth/permissions';
import { decimal, money, quantity } from '@/lib/financial/decimal';
import { issueAtAverageCost } from '@/modules/costing/weighted-average';
import { appendJournalEntry } from '@/modules/accounting/ledger';
import { serviceMaterialUsageLabels, type ServiceMaterialIssueCommand, type ServiceMaterialUsage } from '@/lib/validation/service-materials';

type Actor = { id: string; name: string; role: string };
type StoredIssue = {
  id: string; payloadHash: string; createdByUserId: string; jobId: string; jobNumber: string; divisionId: string;
  locationId: string; productId: string; productName: string; sku: string; unitId: string; unitName: string;
  quantity: Decimal128; unitCost: Decimal128; totalCost: Decimal128; originMode: 'online' | 'offline'; status: 'posted';
  occurredAt: Date; createdAt: Date; usageKind?: ServiceMaterialUsage;
};

function issueHash(command: ServiceMaterialIssueCommand) {
  const { originMode: _originMode, ...financialCommand } = command;
  return createHash('sha256').update(JSON.stringify(financialCommand)).digest('hex');
}

function text(value: unknown, fallback = '0') {
  return value && typeof value === 'object' && 'toString' in value ? String(value) : typeof value === 'string' || typeof value === 'number' ? String(value) : fallback;
}

export async function issueServiceMaterialInTransaction(database: Db, session: ClientSession, actor: Actor, command: ServiceMaterialIssueCommand) {
  if (!hasPermission(actor.role, 'service.manage') || !hasPermission(actor.role, 'inventory.consume')) throw new Error('SERVICE_MATERIAL_NOT_AUTHORIZED');
  const issues = database.collection<StoredIssue & Record<string, unknown>>('service_material_issues');
  const digest = issueHash(command);
  const previous = await issues.findOne({ id: command.issueId }, { session });
  if (previous) {
    if (previous.createdByUserId !== actor.id || previous.payloadHash !== digest) throw new Error('SERVICE_MATERIAL_ID_CONFLICT');
    const currentJob = await database.collection<{ id: string; revision: number; materialCostTotal?: Decimal128; assignedTechnicianId?: string }>('service_jobs')
      .findOne({ id: previous.jobId, divisionId: 'aquarium-service' }, { session, projection: { _id: 0, id: 1, revision: 1, materialCostTotal: 1, assignedTechnicianId: 1 } });
    if (!currentJob || (actor.role === 'service_technician' && currentJob.assignedTechnicianId !== actor.id)) throw new Error('SERVICE_JOB_UNAVAILABLE');
    return { issue: previous, materialCostTotal: text(currentJob.materialCostTotal), duplicate: true };
  }

  const division = await database.collection('divisions').findOne({ id: 'aquarium-service', active: true }, { session, projection: { _id: 0, id: 1 } });
  if (!division) throw new Error('SERVICE_DIVISION_UNAVAILABLE');
  const location = await database.collection<{ id: string; name: string; active: boolean; divisionIds: string[] }>('inventory_locations')
    .findOne({ id: 'aquarium-service', active: true, divisionIds: 'aquarium-service' }, { session, projection: { _id: 0, id: 1, name: 1, active: 1, divisionIds: 1 } });
  if (!location) throw new Error('SERVICE_INVENTORY_UNAVAILABLE');

  const jobs = database.collection<{ id: string; jobNumber: string; divisionId: string; assignedTechnicianId?: string; status: string; revision: number; materialCostTotal?: Decimal128; updatedAt?: Date }>('service_jobs');
  const job = await jobs.findOne({ id: command.jobId, divisionId: 'aquarium-service' }, { session });
  if (!job || (actor.role === 'service_technician' && job.assignedTechnicianId !== actor.id)) throw new Error('SERVICE_JOB_UNAVAILABLE');
  if (job.status === 'completed' || job.status === 'cancelled') throw new Error('SERVICE_JOB_TERMINAL');

  const product = await database.collection<{ id: string; name: string; sku: string; unitId: string; trackStock: boolean; active: boolean }>('products')
    .findOne({ id: command.productId, active: true, trackStock: true }, { session, projection: { _id: 0, id: 1, name: 1, sku: 1, unitId: 1, trackStock: 1, active: 1 } });
  if (!product) throw new Error('SERVICE_MATERIAL_PRODUCT_UNAVAILABLE');
  const catalog = await database.collection<{ _id: string; units: Array<{ id: string; name: string; precision: number }> }>('catalog_config')
    .findOne({ _id: 'main' }, { session, projection: { units: 1 } });
  const unit = catalog?.units.find(row => row.id === product.unitId);
  if (!unit) throw new Error('SERVICE_MATERIAL_UNIT_UNAVAILABLE');

  let amount;
  try { amount = quantity(command.quantity, unit.precision); }
  catch { throw new Error('SERVICE_MATERIAL_QUANTITY_INVALID'); }
  if (amount.lte(0) || amount.decimalPlaces() > unit.precision) throw new Error('SERVICE_MATERIAL_QUANTITY_INVALID');
  const balanceId = `${product.id}|${location.id}`;
  const balances = database.collection<Record<string, unknown> & { _id: string; onHand: Decimal128; weightedAverageCost: Decimal128; revision?: number; createdAt?: Date }>('stock_balances');
  const balance = await balances.findOne({ _id: balanceId }, { session });
  if (!balance) throw new Error('INSUFFICIENT_STOCK');
  const onHand = decimal(text(balance.onHand));
  const reserved = decimal(text(balance.reserved));
  const offlineAllocated = decimal(text(balance.offlineAllocated));
  if (onHand.minus(reserved).minus(offlineAllocated).lt(amount)) throw new Error('INSUFFICIENT_STOCK');
  const unitCost = decimal(text(balance.weightedAverageCost));
  let issued;
  try { issued = issueAtAverageCost({ quantity: onHand.toFixed(unit.precision), averageUnitCost: unitCost.toFixed(8) }, amount.toFixed(unit.precision)); }
  catch { throw new Error('INSUFFICIENT_STOCK'); }
  const totalCost = money(issued.costOfIssue);
  const now = new Date();
  const occurredAt = command.occurredAt ? new Date(command.occurredAt) : now;
  const stockValue = money(decimal(issued.remaining.quantity).times(issued.remaining.averageUnitCost));
  await balances.replaceOne({ _id: balanceId }, {
    ...balance, onHand: Decimal128.fromString(issued.remaining.quantity),
    weightedAverageCost: Decimal128.fromString(issued.remaining.averageUnitCost), stockValue: Decimal128.fromString(stockValue.toFixed(2)),
    revision: Number(balance.revision || 0) + 1, updatedAt: now
  }, { session });

  const issue: StoredIssue = {
    id: command.issueId, payloadHash: digest, createdByUserId: actor.id, jobId: job.id, jobNumber: job.jobNumber,
    divisionId: 'aquarium-service', locationId: location.id, productId: product.id, productName: product.name, sku: product.sku,
    unitId: product.unitId, unitName: unit.name, quantity: Decimal128.fromString(amount.toFixed(unit.precision)),
    unitCost: Decimal128.fromString(unitCost.toFixed(8)), totalCost: Decimal128.fromString(totalCost.toFixed(2)),
    originMode: command.originMode, status: 'posted', occurredAt, createdAt: now,
    ...(command.usageKind ? { usageKind: command.usageKind } : {})
  };
  await issues.insertOne(issue, { session });
  await database.collection('inventory_movements').insertOne({
    id: randomUUID(), operationId: issue.id, lineId: 'material', productId: product.id, divisionId: issue.divisionId,
    locationId: location.id, jobId: job.id, kind: 'consumption', quantityDelta: Decimal128.fromString(amount.negated().toFixed(unit.precision)),
    unitCost: Decimal128.fromString(unitCost.toFixed(8)), totalCost: Decimal128.fromString(totalCost.toFixed(2)),
    sourceType: 'service-material', sourceId: issue.id, occurredAt, createdAt: now
  }, { session });

  const jobUpdate = await jobs.updateOne(
    { id: job.id, divisionId: 'aquarium-service', revision: job.revision, status: { $nin: ['completed', 'cancelled'] } },
    { $inc: { materialCostTotal: Decimal128.fromString(totalCost.toFixed(2)) }, $set: { updatedAt: now } }, { session }
  );
  if (jobUpdate.matchedCount !== 1) throw new Error('SERVICE_MATERIAL_CHANGED');
  const updatedJob = await jobs.findOne({ id: job.id, divisionId: 'aquarium-service' }, { session, projection: { _id: 0, id: 1, materialCostTotal: 1 } });
  await database.collection('service_job_events').insertOne({
    id: randomUUID(), jobId: job.id, divisionId: 'aquarium-service', eventType: 'material_issued', actorId: actor.id,
    actorName: actor.name, createdByUserId: actor.id, assignedTechnicianId: job.assignedTechnicianId || null,
    status: job.status, changedFields: ['materials'], summary: `${amount.toFixed(unit.precision)} ${unit.name} of ${product.name} issued${issue.usageKind ? ` · ${serviceMaterialUsageLabels[issue.usageKind]}` : ''}`,
    ...(issue.usageKind ? { usageKind: issue.usageKind } : {}),
    originMode: command.originMode, occurredAt, createdAt: now
  }, { session });
  if (totalCost.isPositive()) await appendJournalEntry(database, session, {
    transactionId: `service-material:${issue.id}`, divisionId: issue.divisionId, occurredAt,
    description: `Service job ${job.jobNumber} material issue`,
    lines: [
      { accountId: 'account-5000', debit: totalCost.toFixed(2), credit: '0.00', divisionId: issue.divisionId, memo: 'Service materials consumed' },
      { accountId: 'account-1200', debit: '0.00', credit: totalCost.toFixed(2), divisionId: issue.divisionId, memo: 'Service inventory issued' }
    ]
  });

  return { issue, materialCostTotal: text(updatedJob?.materialCostTotal, '0.00'), duplicate: false };
}
