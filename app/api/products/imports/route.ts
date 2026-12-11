import { NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/auth/current-user';
import { hasPermission } from '@/lib/auth/permissions';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const context = await getAuthenticatedUser();
  if (!context) return NextResponse.json({ error: 'Please sign in again.' }, { status: 401, headers: { 'Cache-Control': 'no-store' } });
  if (!hasPermission(context.user.role, 'products.manage')) return NextResponse.json({ error: 'You do not have permission to view product import history.' }, { status: 403, headers: { 'Cache-Control': 'no-store' } });
  const imports = await context.database.collection('catalog_import_batches')
    .find({}, { projection: { _id: 1, sourceFileName: 1, sourceRowCount: 1, createdProductCount: 1, skippedRowCount: 1, skippedRows: 1, createdByName: 1, createdAt: 1 }, sort: { createdAt: -1 }, limit: 10 })
    .toArray();
  return NextResponse.json({ imports: imports.map(row => ({
    importId: String(row._id), sourceFileName: String(row.sourceFileName || 'products.csv'), sourceRowCount: Number(row.sourceRowCount || 0),
    createdProductCount: Number(row.createdProductCount || 0), skippedRowCount: Number(row.skippedRowCount || 0),
    skippedRows: Array.isArray(row.skippedRows) ? row.skippedRows.slice(0, 100).flatMap((item: unknown) => {
      if (!item || typeof item !== 'object') return [];
      const skipped = item as { rowNumber?: unknown; reasons?: unknown };
      if (typeof skipped.rowNumber !== 'number' || !Array.isArray(skipped.reasons)) return [];
      const reasons = skipped.reasons.filter((reason: unknown): reason is string => typeof reason === 'string').slice(0, 20).map((reason: string) => reason.slice(0, 240));
      return reasons.length ? [{ rowNumber: skipped.rowNumber, reasons }] : [];
    }) : [],
    createdByName: String(row.createdByName || 'Staff'), createdAt: row.createdAt instanceof Date ? row.createdAt.toISOString() : null
  })) }, { headers: { 'Cache-Control': 'no-store' } });
}
