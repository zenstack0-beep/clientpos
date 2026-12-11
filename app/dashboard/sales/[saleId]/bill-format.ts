import { defaultBusinessSettings, invoicePaperWidth, type BusinessSettings } from '@/lib/settings/business-settings';

export type BillFormat = 'invoice' | 'receipt';

export function resolveBillFormat(invoiceType: BusinessSettings['invoiceType']): BillFormat {
  return invoiceType === 'thermal' ? 'receipt' : 'invoice';
}

export function resolvePrintAlignment(settings: BusinessSettings) {
  if (settings.printAlignment) return settings.printAlignment;
  const calibrated = (['printPadding', 'textSize', 'shiftRight', 'shiftDown', 'extraTop', 'extraBottom', 'autoCenter'] as const)
    .some(key => settings[key] !== defaultBusinessSettings[key]);
  const fixedRoll = settings.invoiceType === 'thermal' && ['58mm', '80mm', 'custom'].includes(settings.paperWidth);
  return calibrated || fixedRoll ? 'manual' : 'auto';
}

export function billPaperLayout(format: BillFormat, settings: BusinessSettings) {
  const alignment = resolvePrintAlignment(settings);
  const manual = alignment === 'manual';
  const receipt = format === 'receipt';
  const hasRollWidth = settings.paperWidth === '58mm' || settings.paperWidth === '80mm'
    || (settings.paperWidth === 'custom' && settings.customRollWidth <= 112);
  const previewWidth = receipt ? (manual && hasRollWidth ? invoicePaperWidth(settings) : '80mm') : '210mm';
  const maxWidth = receipt && (!manual || settings.paperWidth === 'auto') ? '112mm' : previewWidth;
  // Auto uses the destination's selected media; template type never changes at print time.
  return {
    alignment, previewWidth,
    size: !receipt && manual ? 'A4' : 'auto',
    pageMargin: receipt ? '0' : '8mm',
    maxWidth,
    padding: manual ? (receipt ? `min(${settings.printPadding}mm, 11%)` : `min(${settings.printPadding}mm, 14%)`) : receipt ? '3mm' : '2mm',
    scale: manual ? (settings.printScale ?? 100) / 100 : 1,
    textFactor: manual ? settings.textSize / 100 : 1,
    offsetX: manual ? settings.shiftRight : 0,
    offsetY: manual ? settings.shiftDown : 0,
    top: manual ? settings.extraTop : 0,
    bottom: manual ? settings.extraBottom : 0,
    center: manual ? settings.autoCenter : true
  };
}

export function billPrintPageCss(layout: ReturnType<typeof billPaperLayout>) {
  return `@page bluewater-bill { size: ${layout.size}; margin: ${layout.pageMargin}; }`;
}
