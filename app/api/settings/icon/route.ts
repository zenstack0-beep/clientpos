import { NextResponse } from 'next/server';
import { getDatabase } from '@/lib/database/client';
import { defaultBusinessSettings, readBusinessSettings } from '@/lib/settings/business-settings';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  let settings = defaultBusinessSettings;
  let name = 'Blue Water Aquarium';
  try {
    const database = await getDatabase();
    const business = await database.collection<{ _id: string; name?: string; settings?: unknown }>('business_config').findOne({ _id: 'main' }, { projection: { _id: 0, name: 1, settings: 1 } });
    if (business) { settings = business.settings ? readBusinessSettings(business.settings) : settings; name = business.name || name; }
  } catch { /* Use the safe default icon while setup or the database is unavailable. */ }
  const customIcon = settings.faviconDataUrl.match(/^data:(image\/(?:png|jpeg|webp));base64,([a-z0-9+/=]+)$/i);
  if (customIcon) {
    return new NextResponse(Buffer.from(customIcon[2], 'base64'), { headers: { 'Content-Type': customIcon[1], 'Cache-Control': 'no-store, max-age=0' } });
  }
  const initial = Array.from(name.trim())[0]?.toUpperCase() || 'B';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect x="2" y="2" width="60" height="60" rx="14" fill="${settings.themeColor}"/><text x="32" y="43" text-anchor="middle" font-family="Arial,sans-serif" font-size="34" font-weight="700" fill="#fff">${initial.replace(/[<&>"']/g, '')}</text></svg>`;
  return new NextResponse(svg, { headers: { 'Content-Type': 'image/svg+xml; charset=utf-8', 'Cache-Control': 'no-store, max-age=0' } });
}
