import { invoicePaperWidth, type BusinessSettings } from '@/lib/settings/business-settings';

export type BillFormat = 'invoice' | 'receipt';

export function resolveBillFormat(invoiceType: BusinessSettings['invoiceType']): BillFormat {
  return invoiceType === 'thermal' ? 'receipt' : 'invoice';
}

export function billPaperLayout(format: BillFormat, settings: BusinessSettings) {
  if (format === 'invoice') {
    return { size: 'A4', width: '210mm', padding: `${Math.min(settings.printPadding, 22)}mm` };
  }
  const width = settings.paperWidth === '58mm' || settings.paperWidth === '80mm' || (settings.paperWidth === 'custom' && settings.customRollWidth <= 112)
    ? invoicePaperWidth(settings) : '80mm';
  return { size: null, width, padding: `${Math.min(settings.printPadding, 4)}mm` };
}
