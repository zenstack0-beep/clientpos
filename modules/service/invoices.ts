import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { ClientSession, Db } from 'mongodb';
import { storedFarmSellingUnitPrice } from '@/lib/validation/farm-price';
import { hasPermission } from '@/lib/auth/permissions';
import { createSaleInTransaction } from '@/modules/shop/sales';

const price = z.string().regex(/^\d{1,9}(?:\.\d{1,2})?$/);
const payment = z.object({ method: z.enum(['cash', 'bank_transfer', 'card']), amount: price.refine(v => Number(v) > 0) }).strict();
export const serviceInvoiceSchema = z.object({
  recorded: z.array(z.object({ id: z.string().min(1).max(128), price }).strict()).max(100),
  labor: z.array(z.object({ description: z.string().trim().min(2).max(120), price }).strict()).max(25),
  payment: payment.optional(), discount: price.optional(), notes: z.string().trim().max(300).default(''), cashSessionId: z.string().uuid().optional()
}).strict().refine(v => (v.payment?.method === 'cash') === !!v.cashSessionId);
type Request = z.infer<typeof serviceInvoiceSchema>;
type Actor = { id: string; name: string; role: string; deviceId?: string };
type Job = { id: string; jobNumber: string; customerId: string; serviceLocationId?: string; serviceLocationName: string; status: string; invoiceSaleId?: string };
type StoredSale = { id: string; invoiceNumber: string };
const division = 'aquarium-service';

export const canIssueServiceInvoice = (role: string) => hasPermission(role, 'service.manage') && hasPermission(role, 'accounting.post') && hasPermission(role, 'sales.create');
export class ServiceInvoiceConflict extends Error {}

export function fishPlacementInvoiceRate(atPlacement: unknown, currentBatch: unknown) {
  const snapshot = storedFarmSellingUnitPrice(atPlacement);
  if (snapshot !== undefined) return { defaultUnitPrice: snapshot, rateSource: 'placement' as const };
  const fallback = storedFarmSellingUnitPrice(currentBatch);
  return fallback === undefined ? {} : { defaultUnitPrice: fallback, rateSource: 'batch' as const };
}

export async function serviceInvoiceData(db: Db, jobId: string, session?: ClientSession) {
  const job = await db.collection<Job>('service_jobs').findOne({ id: jobId, divisionId: division }, { session });
  if (!job) throw new ServiceInvoiceConflict('Service job not found.');
  if (job.status !== 'completed') throw new ServiceInvoiceConflict('Complete and sync the service job before invoicing.');
  if (job.invoiceSaleId) {
    const invoice = await db.collection<StoredSale>('sales').findOne({ id: job.invoiceSaleId, serviceJobId: job.id }, { session, projection: { _id: 0, id: 1, invoiceNumber: 1 } });
    if (!invoice) throw new ServiceInvoiceConflict('The linked invoice needs to be checked before billing can continue.');
    return { job, invoice, recorded: [] };
  }
  const posted = await db.collection<{ id: string; productName: string; unitName?: string; quantity: unknown; usageKind?: string }>('service_material_issues')
    .find({ jobId, divisionId: division, status: 'posted' }, { session }).sort({ createdAt: 1, id: 1 }).limit(101).toArray();
  const fish = job.serviceLocationId ? await db.collection<{ _id: string; species: string; quantity: number; sourceBatchId?: string; unitSellingPriceAtPlacement?: string }>('service_site_fish_movements')
    .find({ jobId, action: 'placed', customerId: job.customerId, serviceLocationId: job.serviceLocationId }, { session }).sort({ occurredAt: 1, _id: 1 }).limit(101).toArray() : [];
  if (posted.length + fish.length > 100) throw new ServiceInvoiceConflict('This visit exceeds the supported invoice line count (100 recorded items).');
  const legacyBatchIds = [...new Set(fish.flatMap(row => row.sourceBatchId && storedFarmSellingUnitPrice(row.unitSellingPriceAtPlacement) === undefined ? [row.sourceBatchId] : []))];
  const legacyBatchPrices = legacyBatchIds.length ? await db.collection<{ id: string; divisionId: string; sellingUnitPrice?: string }>('fish_batches')
    .find({ divisionId: 'fish-farm', id: { $in: legacyBatchIds } }, { session, projection: { _id: 0, id: 1, sellingUnitPrice: 1 } }).toArray() : [];
  const priceByBatch = new Map(legacyBatchPrices.map(row => [row.id, row.sellingUnitPrice]));
  const materials = posted.map(x => ({ id: 'material:' + x.id, description: (x.usageKind === 'feed' ? 'Feed: ' : x.usageKind === 'replaced_part' ? 'Replacement part: ' : 'Material: ') + x.productName + (x.unitName ? ' (' + x.unitName + ')' : ''), quantity: String(x.quantity) }));
  return { job, invoice: null, recorded: [...fish.map(x => ({ id: 'fish:' + x._id, description: 'Fish: ' + x.species, quantity: String(x.quantity), ...fishPlacementInvoiceRate(x.unitSellingPriceAtPlacement, priceByBatch.get(x.sourceBatchId || '')) })), ...materials] };
}

export async function issueServiceInvoice(db: Db, session: ClientSession, actor: Actor, jobId: string, input: Request) {
  if (!canIssueServiceInvoice(actor.role)) throw new ServiceInvoiceConflict('Only an authorized owner or manager can issue service invoices.');
  const { job, invoice, recorded } = await serviceInvoiceData(db, jobId, session);
  if (invoice) return { invoice, existing: true };
  const amounts = new Map(input.recorded.map(x => [x.id, x.price]));
  if (amounts.size !== input.recorded.length || amounts.size !== recorded.length || recorded.some(x => !amounts.has(x.id))) {
    throw new ServiceInvoiceConflict('The job items have changed. Reload the billing panel to check the latest records.');
  }
  const saleId = randomUUID();
  const link = await db.collection<Job>('service_jobs').updateOne({ id: job.id, divisionId: division, status: 'completed', invoiceSaleId: { $exists: false } }, { $set: { invoiceSaleId: saleId } }, { session });
  if (link.modifiedCount !== 1) throw new ServiceInvoiceConflict('Could not link this invoice. Reopen the billing panel.');
  const sale = await createSaleInTransaction(db, session, actor, {
    saleId, divisionId: division, locationId: division, customerId: job.customerId,
    ...(input.cashSessionId ? { cashSessionId: input.cashSessionId } : {}),
    items: [], invoiceDiscount: input.discount || '0.00', payments: input.payment ? [input.payment] : [], originMode: 'online', notes: input.notes
  }, {
    jobId: job.id, jobNumber: job.jobNumber, site: job.serviceLocationName, notes: input.notes,
    lines: [...recorded.map(x => ({ ...x, unitPrice: amounts.get(x.id)! })),
      ...input.labor.map((x, i) => ({ id: 'labor:' + i, description: x.description, quantity: '1', unitPrice: x.price }))]
  });
  const now = new Date();
  await db.collection('service_job_events').insertOne({
    id: randomUUID(), jobId: job.id, divisionId: division, eventType: 'invoice_issued', actorId: actor.id,
    actorName: actor.name, createdByUserId: actor.id, status: 'completed', changedFields: ['invoice'],
    summary: 'Invoice ' + sale.invoiceNumber + ' issued', originMode: 'online', occurredAt: now, createdAt: now
  }, { session });
  return { invoice: { id: sale.saleId, invoiceNumber: sale.invoiceNumber }, existing: false };
}
