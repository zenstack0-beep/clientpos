import { z } from 'zod';
import { money } from '@/lib/financial/decimal';

export const farmSellingUnitPrice = z.string().trim().regex(/^\d{1,9}(?:\.\d{1,2})?$/).transform(value => money(value).toFixed(2));
export const farmBatchPriceSchema = z.object({ sellingUnitPrice: farmSellingUnitPrice }).strict();

export function storedFarmSellingUnitPrice(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const parsed = farmSellingUnitPrice.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}
