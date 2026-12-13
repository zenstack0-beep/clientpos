import Decimal from 'decimal.js';

type StoredPrice = string | { toString(): string } | null | undefined;
type PriceTiers = { retailPrice: StoredPrice; wholesalePrice?: StoredPrice };

export const posPriceTier = (customerType?: string | null) => customerType === 'wholesale' ? 'wholesale' : 'retail';

export function resolvePosUnitPrice(product: PriceTiers, customerType?: string | null): string | null {
  const selected = posPriceTier(customerType) === 'wholesale' ? product.wholesalePrice : product.retailPrice;
  const text = selected == null ? '' : String(selected).trim();
  if (!text) return null;
  try {
    const value = new Decimal(text);
    return value.isFinite() && value.gte(0) ? text : null;
  } catch { return null; }
}
