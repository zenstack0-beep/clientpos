/** Keep local Farm rows aligned with the persisted depletion rule. */
export function applyFarmMortality<T extends { remainingQuantity: string; status: string }>(batch: T, quantity: string): T {
  const remaining = Math.max(0, Number(batch.remainingQuantity) - Number(quantity));
  return { ...batch, remainingQuantity: String(remaining), status: remaining === 0 ? 'depleted' : 'active' };
}
