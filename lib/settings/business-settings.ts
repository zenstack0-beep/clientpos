import { z } from 'zod';

const imageDataUrl = z.string().max(420_000).refine(value => value === '' || /^data:image\/(png|jpeg|webp);base64,[a-z0-9+/=]+$/i.test(value), 'Use a PNG, JPEG, or WebP image under 300 KB.');

export const businessSettingsSchema = z.object({
  tagline: z.string().trim().max(120),
  description: z.string().trim().max(300),
  phone: z.string().trim().max(40),
  additionalPhone: z.string().trim().max(40),
  address: z.string().trim().max(300),
  email: z.union([z.literal(''), z.string().trim().email().max(254)]),
  currencySymbol: z.string().trim().min(1).max(8),
  invoicePrefix: z.string().trim().min(1).max(12).regex(/^[a-zA-Z0-9_-]+$/),
  purchasePrefix: z.string().trim().min(1).max(12).regex(/^[a-zA-Z0-9_-]+$/),
  defaultLowStockLevel: z.number().min(0).max(9999999999),
  maxCashierDiscountPercent: z.number().min(0).max(100),
  belowCostPolicy: z.enum(['strict', 'manager_approval']),
  logoDataUrl: imageDataUrl,
  signatureDataUrl: imageDataUrl,
  faviconDataUrl: z.string().max(70_000).refine(value => value === '' || /^data:image\/(png|jpeg|webp);base64,[a-z0-9+/=]+$/i.test(value), 'Use a PNG, JPEG, or WebP application icon up to 48 KB.'),
  themeColor: z.string().regex(/^#[0-9a-f]{6}$/i),
  darkMode: z.boolean(),
  invoiceType: z.enum(['business', 'thermal']),
  paperWidth: z.enum(['auto', '80mm', '58mm', 'custom', 'a4', 'letter']),
  customRollWidth: z.number().min(40).max(216),
  printAlignment: z.enum(['auto', 'manual']).optional(),
  printScale: z.number().min(65).max(135).optional(),
  printPadding: z.number().min(0).max(30),
  textSize: z.number().min(60).max(160),
  shiftRight: z.number().min(-30).max(30),
  shiftDown: z.number().min(-30).max(30),
  extraTop: z.number().min(0).max(100),
  extraBottom: z.number().min(0).max(100),
  autoCenter: z.boolean(),
  receiptFooter: z.string().trim().max(500),
  returnPolicy: z.string().trim().max(500),
  warrantyText: z.string().trim().max(500)
}).strict();

export type BusinessSettings = z.infer<typeof businessSettingsSchema>;

export const businessSettingsCommandSchema = z.object({
  recordId: z.literal('main'),
  baseRevision: z.number().int().nonnegative(),
  businessName: z.string().trim().min(2).max(120),
  settings: businessSettingsSchema
}).strict();

export const defaultBusinessSettings: BusinessSettings = {
  tagline: '', description: '', phone: '', additionalPhone: '', address: '', email: '', currencySymbol: 'LKR',
  invoicePrefix: 'BW', purchasePrefix: 'BWP', defaultLowStockLevel: 0, maxCashierDiscountPercent: 100, belowCostPolicy: 'manager_approval',
  logoDataUrl: '', signatureDataUrl: '', faviconDataUrl: '', themeColor: '#0b8d80', darkMode: false,
  invoiceType: 'business', paperWidth: 'auto', customRollWidth: 80, printPadding: 8, textSize: 100,
  shiftRight: 0, shiftDown: 0, extraTop: 0, extraBottom: 0, autoCenter: true,
  receiptFooter: 'Thank you for your business.', returnPolicy: '', warrantyText: ''
};

export function readBusinessSettings(value: unknown): BusinessSettings {
  const parsed = businessSettingsSchema.partial().safeParse(value || {});
  return { ...defaultBusinessSettings, ...(parsed.success ? parsed.data : {}) };
}

export function invoicePaperWidth(settings: BusinessSettings): string {
  if (settings.paperWidth === '58mm') return '58mm';
  if (settings.paperWidth === '80mm') return '80mm';
  if (settings.paperWidth === 'custom') return `${settings.customRollWidth}mm`;
  if (settings.paperWidth === 'a4') return '210mm';
  if (settings.paperWidth === 'letter') return '216mm';
  return '100%';
}

export function businessIconDataUrl(name: string, settings: BusinessSettings): string {
  if (settings.faviconDataUrl) return settings.faviconDataUrl;
  const initial = Array.from(name.trim())[0]?.toUpperCase() || 'B';
  const glyph = initial.replace(/[&<>"']/g, value => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[value]!);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect x="2" y="2" width="60" height="60" rx="14" fill="${settings.themeColor}"/><text x="32" y="43" text-anchor="middle" font-family="Arial,sans-serif" font-size="34" font-weight="700" fill="#fff">${glyph}</text></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}
