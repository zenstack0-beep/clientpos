import { NextResponse } from 'next/server';
import { clearSession } from '@/lib/security/session';

export async function POST() {
  await clearSession();
  return NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
}
