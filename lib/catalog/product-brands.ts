export type ProductBrand = { id: string; label: string; inactive?: boolean };

export function legacyProductBrands(values: unknown[]): ProductBrand[] {
  return [...new Set(values.filter((value): value is string => typeof value === 'string' && Boolean(value.trim())))].sort((a, b) => a.localeCompare(b))
    .map(label => ({ id: label, label }));
}

export function isAllowedProductBrand(brand: string, config?: { productBrands?: ProductBrand[] } | null) {
  // Until a catalogue owner first configures brands, retain older client's free-text compatibility.
  return !brand || !config?.productBrands || config.productBrands.some(option => option.label === brand && !option.inactive);
}
