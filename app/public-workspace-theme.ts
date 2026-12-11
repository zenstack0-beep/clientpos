import { cache } from 'react';
import type { Viewport } from 'next';
import { getDatabase } from '@/lib/database/client';
import { defaultBusinessSettings } from '@/lib/settings/business-settings';

import { workspaceThemeStyle } from '@/lib/settings/workspace-theme';

const getPublicTheme = cache(async () => {
  try {
    const database = await getDatabase();
    // Public pages need one validated colour, never the rest of business settings.
    const doc = await database.collection<{ _id: string; settings?: { themeColor?: unknown } }>('business_config')
      .findOne({ _id: 'main' }, { projection: { _id: 0, 'settings.themeColor': 1 }, maxTimeMS: 1500 });
    const colour = doc?.settings?.themeColor;
    if (typeof colour === 'string' && /^#[0-9a-f]{6}$/i.test(colour)) return colour;
  } catch { /* Keep sign-in and first-time setup available without configured branding. */ }
  return defaultBusinessSettings.themeColor;
});

export async function publicWorkspaceStyle() {
  return workspaceThemeStyle(await getPublicTheme());
}

export async function publicWorkspaceViewport(): Promise<Viewport> {
  return { width: 'device-width', initialScale: 1, themeColor: await getPublicTheme() };
}
