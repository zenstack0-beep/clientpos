import { z } from 'zod';

const operation = z.object({
  operationId: z.string().uuid(),
  createdByUserId: z.string().uuid(),
  schemaVersion: z.literal(1),
  kind: z.enum(['sale.create','sale.return','purchase.create','purchase.return','customer.payment','supplier.payment','expense.create','inventory.adjust','inventory.transfer','inventory.consume','farm.production','farm.mortality','farm.tank.create','farm.sale','service.job','service.invoice','customer.create','product.upsert','product.update','product.import','business.settings']),
  divisionId: z.string().min(1).max(64),
  payload: z.record(z.string(), z.unknown())
}).strict();

export const syncPushSchema = z.object({ deviceId: z.string().uuid(), operations: z.array(operation).min(1).max(50) }).strict();
