import { timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { getDatabase } from '@/lib/database/client';
import { writeSession } from '@/lib/security/session';
import { initializeFirstWorkspace } from '@/lib/auth/initial-workspace';
import { setupSchema } from '@/lib/validation/auth';

export const runtime = 'nodejs';

function tokenMatches(supplied: string, expected: string): boolean {
  const a = Buffer.from(supplied), b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function POST(request: Request) {
  const expectedToken = process.env.INITIAL_ADMIN_SETUP_TOKEN;
  if (!expectedToken || expectedToken.length < 32 || !process.env.AUTH_SECRET || process.env.AUTH_SECRET.length < 32 || !process.env.MONGODB_URI || !process.env.MONGODB_DATABASE) return NextResponse.json({ error: 'Initial administrator setup is not enabled.' }, { status: 404 });
  const rawBody = await request.text();
  if (Buffer.byteLength(rawBody) > 8192) return NextResponse.json({ error: 'Setup request is too large.' }, { status: 413 });
  let body: unknown = null;
  try { body = JSON.parse(rawBody); } catch { /* validation returns a generic message below */ }
  const parsed = setupSchema.safeParse(body);
  if (!parsed.success) {
    const invalidFields = [...new Set(parsed.error.issues.map(issue => String(issue.path[0] || 'request')))];
    return NextResponse.json({ error: 'Check the setup details and try again.', invalidFields }, { status: 400, headers: { 'Cache-Control': 'no-store' } });
  }
  if (!tokenMatches(parsed.data.setupToken, expectedToken)) return NextResponse.json({ error: 'Setup token is invalid.' }, { status: 403 });
  const database = await getDatabase();
  const owner = await initializeFirstWorkspace(database, {
    name: parsed.data.ownerName, username: parsed.data.username, password: parsed.data.password, businessName: parsed.data.businessName
  });
  if (!owner) return NextResponse.json({ error: 'A workspace or prior data already exists; initial setup made no changes.' }, { status: 409 });
  await writeSession(owner);
  return NextResponse.json({ ok: true }, { status: 201 });
}
