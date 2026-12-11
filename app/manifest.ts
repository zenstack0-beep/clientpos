import type { MetadataRoute } from 'next';
import { getDatabase } from '@/lib/database/client';
import { defaultBusinessSettings, readBusinessSettings } from '@/lib/settings/business-settings';

export const dynamic = 'force-dynamic';

export default async function manifest(): Promise<MetadataRoute.Manifest> {
  let name = 'Blue Water Aquarium';
  let settings = defaultBusinessSettings;
  try {
    const database = await getDatabase();
    const business = await database.collection<{ _id: string; name?: string; settings?: unknown }>('business_config').findOne({ _id: 'main' }, { projection: { _id: 0, name: 1, settings: 1 } });
    if (business) { name = business.name || name; settings = business.settings ? readBusinessSettings(business.settings) : settings; }
  } catch { /* Provide the branded default manifest until a workspace is configured. */ }
  const iconMimeType = settings.faviconDataUrl.match(/^data:(image\/(?:png|jpeg|webp));base64,/i)?.[1] || 'image/svg+xml';
  return {
    name, short_name: name.slice(0, 24), description: settings.description || 'Offline-first business workspace',
    start_url: '/dashboard', scope: '/', display: 'standalone', orientation: 'any',
    background_color: settings.darkMode ? '#101c29' : '#edf2f6', theme_color: settings.themeColor,
    icons: [{ src: '/api/settings/icon', sizes: 'any', type: iconMimeType, purpose: 'any' }]
  };
}
