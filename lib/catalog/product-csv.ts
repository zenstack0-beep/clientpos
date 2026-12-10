export type ProductCsvRow = {
  id: string;
  name: string;
  sku: string;
  barcode: string;
  brand: string;
  category: string;
  type: string;
  unit: string;
  retailPrice: string;
  wholesalePrice?: string;
  cost?: string;
  minimumStock: string;
  trackStock: boolean;
  active: boolean;
};

function csvCell(value: string | boolean | undefined) {
  const text = String(value ?? '');
  const spreadsheetSafe = /^[\t\r ]*[=+\-@]/.test(text) ? `'${text}` : text;
  return `"${spreadsheetSafe.replaceAll('"', '""')}"`;
}

export function buildProductCsv(rows: ProductCsvRow[], includeCost: boolean) {
  const fields: Array<[string, keyof ProductCsvRow]> = [
    ['product_id', 'id'], ['name', 'name'], ['sku', 'sku'], ['barcode', 'barcode'], ['brand', 'brand'],
    ['category', 'category'], ['type', 'type'], ['unit', 'unit'], ['retail_price', 'retailPrice']
  ];
  if (includeCost) fields.push(['wholesale_price', 'wholesalePrice'], ['purchase_cost', 'cost']);
  fields.push(['minimum_stock', 'minimumStock'], ['track_stock', 'trackStock'], ['active', 'active']);
  const header = fields.map(([name]) => csvCell(name)).join(',');
  const records = rows.map(row => fields.map(([, key]) => csvCell(row[key])).join(','));
  return `\uFEFF${[header, ...records].join('\r\n')}\r\n`;
}
