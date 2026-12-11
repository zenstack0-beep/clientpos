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

const fieldsFor = (includeCost: boolean): Array<[string, keyof ProductCsvRow]> => {
  const fields: Array<[string, keyof ProductCsvRow]> = [
    ['product_id', 'id'], ['name', 'name'], ['sku', 'sku'], ['barcode', 'barcode'], ['brand', 'brand'],
    ['category', 'category'], ['type', 'type'], ['unit', 'unit'], ['retail_price', 'retailPrice']
  ];
  if (includeCost) fields.push(['wholesale_price', 'wholesalePrice'], ['purchase_cost', 'cost']);
  fields.push(['minimum_stock', 'minimumStock'], ['track_stock', 'trackStock'], ['active', 'active']);
  return fields;
};

export function buildProductCsvHeader(includeCost: boolean) {
  return fieldsFor(includeCost).map(([name]) => csvCell(name)).join(',');
}

export function buildProductCsvRecord(row: ProductCsvRow, includeCost: boolean) {
  return fieldsFor(includeCost).map(([, key]) => csvCell(row[key])).join(',');
}

export function buildProductCsv(rows: ProductCsvRow[], includeCost: boolean) {
  const records = rows.map(row => buildProductCsvRecord(row, includeCost));
  return `\uFEFF${[buildProductCsvHeader(includeCost), ...records].join('\r\n')}\r\n`;
}

export interface ProductCsvCursor<T> {
  next(): Promise<T | null>;
  close(): Promise<unknown>;
}

export function createProductCsvStream<T>(
  cursor: ProductCsvCursor<T>,
  toRow: (document: T) => ProductCsvRow,
  includeCost: boolean,
  signal?: AbortSignal
) {
  const encoder = new TextEncoder();
  let cancelled = false;
  let closed = false;
  let streamController: ReadableStreamDefaultController<Uint8Array> | undefined;
  const closeCursor = async () => {
    if (closed) return;
    closed = true;
    signal?.removeEventListener('abort', onAbort);
    await cursor.close();
  };
  const onAbort = () => {
    cancelled = true;
    void closeCursor().catch(() => undefined);
    try { streamController?.close(); } catch { /* the consumer already cancelled the stream */ }
  };
  if (signal?.aborted) onAbort();
  else signal?.addEventListener('abort', onAbort, { once: true });

  return new ReadableStream<Uint8Array>({
    start(controller) {
      streamController = controller;
      if (cancelled) {
        controller.close();
        return;
      }
      controller.enqueue(encoder.encode(`\uFEFF${buildProductCsvHeader(includeCost)}\r\n`));
    },
    async pull(controller) {
      if (cancelled) return;
      try {
        const document = await cursor.next();
        if (cancelled) return;
        if (document === null) {
          await closeCursor();
          controller.close();
          return;
        }
        controller.enqueue(encoder.encode(`${buildProductCsvRecord(toRow(document), includeCost)}\r\n`));
      } catch (error) {
        await closeCursor().catch(() => undefined);
        if (!cancelled) controller.error(error);
      }
    },
    async cancel() {
      cancelled = true;
      await closeCursor();
    }
  }, { highWaterMark: 0 });
}
