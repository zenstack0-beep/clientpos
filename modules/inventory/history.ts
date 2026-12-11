export function inventoryHistoryFilter(locationIds: string[]) {
  return { locationId: { $in: [...new Set(locationIds)] } };
}

export function inventoryHistoryProjection(includeCosts: boolean) {
  return {
    _id: 0, id: 1, productId: 1, locationId: 1, kind: 1, quantityDelta: 1,
    sourceType: 1, sourceId: 1, reason: 1, occurredAt: 1,
    ...(includeCosts ? { unitCost: 1, totalCost: 1 } : {})
  };
}
