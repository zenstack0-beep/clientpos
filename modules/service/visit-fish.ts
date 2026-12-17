import { z } from 'zod';

export const visitFishEntry = z.object({
  species: z.string().max(160).transform(name => name.normalize('NFKC').replace(/\p{Cf}/gu, '').replace(/\s+/g, ' ').trim())
    .pipe(z.string().min(2).max(80).regex(/\p{L}/u)),
  quantity: z.number().int().min(1).max(100000)
}).strict();

export const visitFishUpdate = z.object({
  expectedRevision: z.number().int().min(0),
  entries: z.array(visitFishEntry).max(50)
}).strict();

export type VisitFishEntry = z.infer<typeof visitFishEntry>;
export type VisitFishRecord = {
  revision: number;
  entries: VisitFishEntry[];
  recordedByUserId: string;
  recordedAt: Date;
};
export type VisitFishSummary = { jobNumber: string; visitedAt: string; entries: VisitFishEntry[] };
export type VisitFishView = { previous: VisitFishSummary | null; entries: VisitFishEntry[]; revision: number; canEdit: boolean };

export function speciesKey(name: string): string {
  return name.normalize('NFKC').replace(/\p{Cf}/gu, '').toLocaleLowerCase('en-US').match(/[\p{L}\p{N}]+/gu)?.join(' ') || '';
}

export function validateVisitSpecies(entries: VisitFishEntry[], previous: VisitFishEntry[], next: VisitFishEntry[]) {
  const previousNames = new Set(previous.map(entry => speciesKey(entry.species)));
  const nextNames = new Set(next.map(entry => speciesKey(entry.species)));
  const current = new Set<string>();
  for (const entry of entries) {
    const key = speciesKey(entry.species);
    if (current.has(key)) return `${entry.species} is already on this visit. Enter its total quantity on one line.`;
    if (previousNames.has(key)) return `${entry.species} was recorded on the last visit with fish. Choose another species.`;
    if (nextNames.has(key)) return `${entry.species} is already recorded on the next visit with fish. Choose another species.`;
    current.add(key);
  }
  return null;
}

const movementQuantity = z.number().int().min(1).max(100000);
const placementPurpose = z.enum(['rotation', 'replacement', 'customer_request']);
const removalKind = z.enum(['mortality', 'replacement', 'other']);
const placement = z.object({
  batchId: z.string().min(1).max(100),
  quantity: movementQuantity,
  purpose: placementPurpose.default('rotation'),
  note: z.string().trim().min(2).max(200).optional()
}).strict().refine(input => input.purpose === 'rotation' || Boolean(input.note), { path: ['note'] });
export const visitFishMovement = z.object({
  operationId: z.uuid(),
  expectedRevision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER - 1),
  startVisit: z.literal(true).optional(),
  placements: z.array(placement).max(25),
  removals: z.array(z.object({
    holdingId: z.string().min(1).max(100), quantity: movementQuantity, reason: z.string().trim().min(2).max(200),
    kind: removalKind.default('other')
  }).strict()).max(25)
}).strict().refine(input => input.placements.length + input.removals.length > 0 && (!input.startVisit || (input.placements.length > 0 && input.removals.length === 0)));

export type VisitFishMovement = z.input<typeof visitFishMovement>;
export type VisitFishPlacementPurpose = z.infer<typeof placementPurpose>;
export type VisitFishRemovalKind = z.infer<typeof removalKind>;
export type FarmFishOption = { id: string; batchCode: string; species: string; tankName: string; available: number };
export type SiteFishOption = { id: string; species: string; quantity: number; sourceBatchCode: string };
export type VisitFishAudit = SiteFishOption & {
  action: 'placed' | 'removed'; purpose?: VisitFishPlacementPurpose; kind?: VisitFishRemovalKind; note?: string; reason?: string; occurredAt: string;
};
export type VisitFishStockView = VisitFishView & { canStartVisit?: boolean; jobRevision?: number; jobInProgress?: boolean; farmBatches: FarmFishOption[]; siteStock: SiteFishOption[]; movements: VisitFishAudit[]; duplicate?: boolean };
