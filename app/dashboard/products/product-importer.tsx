'use client';

import { useCallback, useEffect, useState, type ChangeEvent } from 'react';
import { useRouter } from 'next/navigation';
import { decryptPayload } from '@/lib/offline/crypto';
import { getLocalDatabase, prepareLocalData } from '@/lib/offline/database';
import { commitOfflineOperation } from '@/lib/offline/outbox';
import { syncPendingOperations } from '@/lib/offline/sync-client';
import { buildProductImportTemplate, parseProductImportCsv, type ProductImportPreviewRow } from '@/lib/catalog/product-import';
import { productImportRecordSchema } from '@/lib/validation/product-import';

type ProductCode = { id: string; sku: string; barcode: string };
type Unit = { id: string; name: string; precision: number };
type Supplier = { id: string; name: string };
type ImportHistory = { importId: string; sourceFileName: string; sourceRowCount: number; createdProductCount: number; skippedRowCount: number; skippedRows: Array<{ rowNumber: number; reasons: string[] }>; createdByName: string; createdAt: string | null };
type Preview = { file: File; hash: string; rows: ProductImportPreviewRow[]; sourceRowCount: number };

function markDuplicates(rows: ProductImportPreviewRow[], duplicates: Array<{ rowNumber: number; fields: string[] }>, message: string) {
  const byRow = new Map(duplicates.map(row => [row.rowNumber, row.fields]));
  return rows.map(row => {
    const fields = byRow.get(row.rowNumber) || [];
    if (!fields.length) return row;
    return { ...row, duplicateFields: [...new Set([...row.duplicateFields, ...fields])], errors: [...row.errors, ...fields.map(field => `${field} already exists ${message}.`)] };
  });
}

function fileHash(buffer: ArrayBuffer) {
  return crypto.subtle.digest('SHA-256', buffer).then(hash => Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join(''));
}

export function ProductImporter({ brands, productTypes, categories, units, suppliers, existingProducts, userId, role }: {
  brands?: import('@/lib/catalog/product-brands').ProductBrand[]; productTypes: import('@/lib/catalog/product-types').ProductTypeOption[]; categories: string[]; units: Unit[]; suppliers: Supplier[]; existingProducts: ProductCode[]; userId: string; role: string;
}) {
  const router = useRouter();
  const [preview, setPreview] = useState<Preview | null>(null), [history, setHistory] = useState<ImportHistory[]>([]);
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState(''), [warning, setWarning] = useState('');
  const [queuedImportId, setQueuedImportId] = useState<string>();

  const refreshHistory = useCallback(async () => {
    if (!navigator.onLine) return;
    try {
      const response = await fetch('/api/products/imports', { credentials: 'same-origin', cache: 'no-store' });
      if (response.ok) setHistory(((await response.json()) as { imports?: ImportHistory[] }).imports || []);
    } catch { /* the saved audit history will be available when online */ }
  }, []);

  useEffect(() => {
    const initial = window.setTimeout(() => void refreshHistory(), 0);
    window.addEventListener('bw-local-data-updated', refreshHistory);
    return () => { window.clearTimeout(initial); window.removeEventListener('bw-local-data-updated', refreshHistory); };
  }, [refreshHistory]);

  async function loadFile(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    setBusy(true); setError(''); setNotice(''); setWarning(''); setQueuedImportId(undefined); setPreview(null);
    try {
      if (file.size > 1_000_000) throw new Error('CSV files must be 1 MB or smaller.');
      const buffer = await file.arrayBuffer();
      const text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
      const parsed = parseProductImportCsv(text, { categories, units, suppliers, productTypes, productBrands: brands });
      if (parsed.error) throw new Error(parsed.error);
      if (!parsed.rows.length) throw new Error('The CSV has no product rows.');

      const cacheCodes: ProductCode[] = [...existingProducts];
      await prepareLocalData(userId);
      const cachedProducts = await getLocalDatabase().scopedEntities.where('[userId+collection]').equals([userId, 'products']).toArray();
      for (const cached of cachedProducts) {
        const product = await decryptPayload<Partial<ProductCode>>(cached.encryptedData);
        if (typeof product.id === 'string' && typeof product.sku === 'string') cacheCodes.push({ id: product.id, sku: product.sku, barcode: typeof product.barcode === 'string' ? product.barcode : '' });
      }
      const uniqueCodes = [...new Map(cacheCodes.map(product => [product.id, product])).values()];
      const existingSkus = new Set(uniqueCodes.map(product => product.sku.toLowerCase()));
      const existingBarcodes = new Set(uniqueCodes.map(product => product.barcode).filter(Boolean));
      let rows = markDuplicates(parsed.rows, parsed.rows.flatMap(row => {
        if (!row.record) return [];
        const fields = [...(row.record.sku && existingSkus.has(row.record.sku.toLowerCase()) ? ['sku'] : []), ...(row.record.barcode && existingBarcodes.has(row.record.barcode) ? ['barcode'] : [])];
        return fields.length ? [{ rowNumber: row.rowNumber, fields }] : [];
      }), 'on this device');

      if (navigator.onLine) {
        const candidates = rows.filter(row => row.record && row.errors.length === 0).map(row => ({ rowNumber: row.rowNumber, sku: row.record!.sku, barcode: row.record!.barcode || '' }));
        if (candidates.length) {
          try {
            const response = await fetch('/api/products/import/preview', { method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rows: candidates }) });
            if (!response.ok) throw new Error('The server could not check catalogue duplicates.');
            const result = await response.json() as { duplicates?: Array<{ rowNumber: number; fields: string[] }> };
            rows = markDuplicates(rows, result.duplicates || [], 'in the catalogue');
          } catch {
            setWarning('Server duplicate checking is unavailable. The server will still reject the whole batch if a product code conflicts during synchronization.');
          }
        }
      } else {
        setWarning('Offline preview checks saved products on this device. The server will recheck every product code before accepting this batch.');
      }
      setPreview({ file, hash: await fileHash(buffer), rows, sourceRowCount: parsed.rows.length });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'This CSV file could not be previewed.');
    } finally { setBusy(false); input.value = ''; }
  }

  function downloadTemplate() {
    const blob = new Blob([buildProductImportTemplate()], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob), link = document.createElement('a');
    link.href = url; link.download = 'blue-water-product-import-template.csv';
    document.body.append(link); link.click(); link.remove(); window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function importValidRows() {
    if (!preview || busy) return;
    const accepted = preview.rows.filter(row => row.record && row.errors.length === 0);
    if (!accepted.length) { setError('There are no valid, unique rows to import.'); return; }
    setBusy(true); setError(''); setNotice('');
    const importId = crypto.randomUUID();
    const rows = accepted.map(row => ({ rowNumber: row.rowNumber, recordId: crypto.randomUUID(), record: row.record! }));
    const skippedRows = preview.rows.filter(row => row.errors.length > 0).map(row => ({ rowNumber: row.rowNumber, reasons: row.errors }));
    const record = {
      importId, sourceFileName: preview.file.name.slice(0, 120), fileHash: preview.hash,
      sourceRowCount: preview.sourceRowCount, skippedRowCount: skippedRows.length, skippedRows, rows
    };
    const validated = productImportRecordSchema.safeParse(record);
    if (!validated.success) { setError('The selected products could not be prepared for import.'); setBusy(false); return; }
    try {
      const supplierNames = new Map(suppliers.map(supplier => [supplier.id, supplier.name]));
      await commitOfflineOperation({
        operation: { operationId: importId, createdByUserId: userId, schemaVersion: 1, kind: 'product.import', divisionId: 'aquarium-shop', payload: { recordId: importId, record: validated.data } },
        projections: rows.map(({ recordId, record: product }) => ({
          collection: 'products', id: recordId, divisionId: 'aquarium-shop', serverRevision: 0, updatedAt: 0,
          data: { id: recordId, ...product, ...(product.supplierId ? { supplierName: supplierNames.get(product.supplierId) || '' } : {}), active: true, revision: 1, syncState: 'pending' }
        }))
      });
      window.dispatchEvent(new CustomEvent('bw-local-data-updated'));
      window.dispatchEvent(new CustomEvent('bw-outbox-pending'));
      if (navigator.onLine) await syncPendingOperations(userId, role);
      const pending = await getLocalDatabase().outbox.get(importId);
      setPreview(null);
      if (pending?.status === 'conflict' || pending?.status === 'rejected') {
        setNotice(`No products in this batch were imported. ${pending.lastError || 'Review the CSV and retry.'}`);
      } else if (pending) {
        setQueuedImportId(importId);
        setNotice(`${accepted.length} products are saved on this device and are waiting to sync.`);
        // Cover an acknowledgement that finished between inspecting the outbox
        // and displaying the queued status. Use only this batch's server row.
        void refreshHistory();
      } else {
        setNotice(`${accepted.length} products imported. ${preview.sourceRowCount - accepted.length} invalid or duplicate rows were skipped.`);
        await refreshHistory(); router.refresh();
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The products could not be queued for import.');
    } finally { setBusy(false); }
  }

  const completedBatch = queuedImportId ? history.find(batch => batch.importId === queuedImportId) : undefined;
  const importNotice = completedBatch
    ? `${completedBatch.createdProductCount} products imported. ${completedBatch.skippedRowCount} invalid or duplicate rows were skipped.`
    : notice;
  const acceptedCount = preview?.rows.filter(row => row.record && row.errors.length === 0).length || 0;
  return <section className="form-panel">
    <div className="form-panel-head"><div><h3>CSV import</h3><p>Preview, validate, and queue up to 100 new products as one all-or-nothing batch.</p><small>Required: name, category, type, unitId, cost, retailPrice, minimumStock. Categories: {categories.join(', ') || 'none configured'}. Unit IDs: {units.map(unit => unit.id).join(', ') || 'none configured'}. Type IDs: {productTypes.map(type => type.id).join(', ') || 'none configured'}. Supplier name must match an active supplier.</small></div><button type="button" className="outline-button" onClick={downloadTemplate}>Download template</button></div>
    <label className="import-file-field">Product CSV<input type="file" accept=".csv,text/csv" onChange={event => void loadFile(event)} disabled={busy}/></label>
    {busy && <p role="status">{preview ? 'Importing products…' : 'Checking CSV rows…'}</p>}
    {error && <p className="form-error" role="alert">{error}</p>}
    {importNotice && <p className="sync-notice" role="status">{importNotice}</p>}
    {warning && <p className="sync-notice" role="status">{warning}</p>}
    {preview && <>
      <div className="form-panel-head"><p>{acceptedCount} ready · {preview.sourceRowCount - acceptedCount} skipped · {preview.sourceRowCount} source rows</p><button type="button" className="primary-link form-submit" disabled={busy || !acceptedCount} onClick={() => void importValidRows()}>{busy ? 'Importing…' : `Import ${acceptedCount} valid products`}</button></div>
      <div className="table-wrap"><table><thead><tr><th>CSV row</th><th>Product</th><th>SKU / Barcode</th><th>Category</th><th>Preview result</th></tr></thead><tbody>{preview.rows.map(row => <tr key={row.rowNumber}><td>{row.rowNumber}</td><td>{row.record?.name || '—'}</td><td>{row.record?.sku || '—'}<small>{row.record?.barcode || 'No barcode'}</small></td><td>{row.record?.category || '—'}</td><td>{row.errors.length ? row.errors.join(' ') : 'Ready to import'}</td></tr>)}</tbody></table></div>
    </>}
    <div className="product-price-history"><h4>Import history</h4>{history.length ? <div className="table-wrap"><table><thead><tr><th>File</th><th>Products added</th><th>Skipped</th><th>Imported by</th><th>Date</th></tr></thead><tbody>{history.map(item => <tr key={item.importId}><td>{item.sourceFileName}</td><td>{item.createdProductCount}</td><td>{item.skippedRowCount}{item.skippedRows.length > 0 && <details><summary>Review skipped rows</summary><ul>{item.skippedRows.map(row => <li key={row.rowNumber}>Row {row.rowNumber}: {row.reasons.join(' ')}</li>)}</ul></details>}</td><td>{item.createdByName}</td><td>{item.createdAt ? new Date(item.createdAt).toLocaleString('en-LK') : '—'}</td></tr>)}</tbody></table></div> : <p>No completed imports are recorded.</p>}</div>
  </section>;
}
