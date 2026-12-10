export type PosSearchProduct = {
  id: string;
  name: string;
  sku: string;
  barcode?: string;
  category?: string;
};

export function filterPosProducts<T extends PosSearchProduct>(products: T[], query: string, category: string): T[] {
  const normalizedQuery = query.trim().toLocaleLowerCase();
  return products.filter(product => {
    if (category && (product.category || 'Uncategorized') !== category) return false;
    if (!normalizedQuery) return true;
    return `${product.name} ${product.sku} ${product.barcode || ''}`.toLocaleLowerCase().includes(normalizedQuery);
  });
}

export function matchScannedProduct<T extends PosSearchProduct>(products: T[], scannedValue: string): T | null {
  const value = scannedValue.trim().toLocaleLowerCase();
  if (!value) return null;
  const barcodes = products.filter(product => product.barcode?.trim().toLocaleLowerCase() === value);
  if (barcodes.length === 1) return barcodes[0];
  if (barcodes.length > 1) return null;
  const skus = products.filter(product => product.sku.trim().toLocaleLowerCase() === value);
  return skus.length === 1 ? skus[0] : null;
}
