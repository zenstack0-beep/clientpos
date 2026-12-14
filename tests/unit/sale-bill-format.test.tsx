import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { businessSettingsCommandSchema, defaultBusinessSettings, readBusinessSettings } from '@/lib/settings/business-settings';
import { BillDocument } from '@/app/dashboard/sales/[saleId]/bill-document';
import { billPaperLayout, billPrintPageCss, resolveBillFormat } from '@/app/dashboard/sales/[saleId]/bill-format';
import SaleInvoicePage from '@/app/dashboard/sales/[saleId]/page';

const test = vi.hoisted(() => ({
  invoiceType: 'business' as 'business' | 'thermal',
  saleId: '7a4a0c42-a859-443f-9baa-c5fd58574d08',
  sale: {
    id: '7a4a0c42-a859-443f-9baa-c5fd58574d08', invoiceNumber: 'AQ-001', customerId: 'customer-1',
    customerName: 'Harbor Aquarium', saleNotes: '', locationId: 'aquarium-service', divisionId: 'aquarium-service',
    occurredAt: new Date('2026-12-01T00:00:00Z'), serviceJobId: 'service-1', serviceJobNumber: 'JOB-5', serviceSite: 'North tank',
    subtotalAmount: '230', discountAmount: '10', totalAmount: '220', paidAmount: '120', dueAmount: '100',
    items: [{ name: 'Guppy', sku: '', quantity: '2.000', unitPrice: '125', discountAmount: '30', netAmount: '220' }],
    payments: [{ method: 'cash', status: 'recorded', amount: '120' }]
  }
}));

vi.mock('@/lib/auth/current-user', () => ({
  requireUser: async () => ({
    user: { id: 'staff-1', role: 'manager' }, database: { collection: (name: string) => ({
      aggregate: () => ({ next: async () => ({ lines: [], tenders: [] }) }),
      findOne: async () => name === 'sales' ? test.sale : name === 'business_config' ? { settings: { ...defaultBusinessSettings, invoiceType: test.invoiceType } } : null,
      find: () => ({ toArray: async () => name === 'payment_allocations' ? [{ paymentId: 'receipt-1', amount: '100' }] :
        name === 'customer_payments' ? [{ id: 'receipt-1', receiptNumber: 'CR-0001', method: 'bank_transfer', status: 'unverified' }] : [] })
    }) }
  })
}));

describe('professional bill formats', () => {
  it('keeps the document type independent from the selected printer paper', () => {
    expect(resolveBillFormat('thermal')).toBe('receipt');
    expect(resolveBillFormat('business')).toBe('invoice');
    const auto = { ...defaultBusinessSettings, printAlignment: 'auto' as const, shiftRight: 9, textSize: 150, printScale: 120, autoCenter: false };
    expect(billPaperLayout('receipt', auto)).toMatchObject({ alignment: 'auto', size: 'auto', maxWidth: '112mm', offsetX: 0, scale: 1, textFactor: 1, center: true });
    expect(billPrintPageCss(billPaperLayout('invoice', auto))).toBe('@page { size: auto; margin: 8mm; }');
    expect(billPrintPageCss(billPaperLayout('receipt', auto))).toBe('@page { size: auto; margin: 0; }');
  });

  it('preserves legacy calibration and validates and restores new print options', () => {
    const legacy = { ...defaultBusinessSettings, invoiceType: 'thermal' as const, paperWidth: '58mm' as const };
    expect(billPaperLayout('receipt', legacy)).toMatchObject({ alignment: 'manual', size: 'auto', maxWidth: '58mm' });
    const settings = readBusinessSettings({ ...legacy, printAlignment: 'manual', printScale: 125, textSize: 115, shiftRight: -2, shiftDown: 3, extraBottom: 8, paperWidth: 'custom', customRollWidth: 72 });
    expect(businessSettingsCommandSchema.safeParse({ recordId: 'main', baseRevision: 0, businessName: 'Blue Water', settings }).success).toBe(true);
    expect(billPaperLayout('receipt', settings)).toMatchObject({ maxWidth: '72mm', scale: 1.25, textFactor: 1.15, offsetX: -2, offsetY: 3, bottom: 8 });
    expect(billPaperLayout('invoice', settings).size).toBe('A4');
  });

  it('picks only the saved settings at the actual sale route and keeps the existing return controls', async () => {
    const params = Promise.resolve({ saleId: test.saleId });
    const markup = async () => renderToStaticMarkup(await SaleInvoicePage({ params }));
    test.invoiceType = 'business';
    const invoice = await markup();
    test.invoiceType = 'thermal';
    const receipt = await markup();
    expect(invoice).toContain('data-bill-format="invoice"');
    expect(invoice).toContain('Unit price');
    expect(invoice).toContain('125.00');
    expect(invoice).toContain('Returns and refunds');
    expect(invoice).not.toContain('?format=receipt');
    expect(receipt).toContain('data-bill-format="receipt"');
    expect(receipt).toContain('2 × LKR 125.00');
    for (const markup of [invoice, receipt]) {
      const customerDocument = markup.match(/<article[\s\S]*?<\/article>/)?.[0];
      expect(customerDocument).toContain('PAYMENT RECORDED');
      expect(customerDocument).toContain('Bank transfer');
      expect(customerDocument).toContain('Recorded');
      expect(customerDocument).not.toMatch(/unverified|not verified|verification pending|>PAID</i);
      expect(markup).toMatch(/no-print">Staff only: payment verification pending/);
    }
    expect(receipt).toContain('CR-0001');
    expect(receipt).toContain('250.00');
    expect(receipt).toContain('Item discounts');
    expect(receipt).toContain('Invoice discount');
    expect(receipt).not.toContain('?format=invoice');
  });

  it('does not suppress unrelated paid or open-balance labels', () => {
    const document = (status: string, outstanding: string, paymentUnverified: boolean) => renderToStaticMarkup(
      <BillDocument format="receipt" businessName="Blue Water" settings={defaultBusinessSettings}
        division="Shop" invoiceNumber="BW-002" date="Sample date" customer="Walk-in" site="Main"
        status={status} paymentUnverified={paymentUnverified} items={[]} subtotal="120" invoiceDiscount="0"
        total="120" paidAtIssue="120" outstanding={outstanding} payments={[]} returns={[]} notes="" />);
    expect(document('PAID', '0.00', false)).toContain('>PAID<');
    expect(document('PAYMENT UNVERIFIED', '0.00', true)).not.toMatch(/unverified|proof of payment|>PAID</i);
    expect(document('PAYMENT UNVERIFIED', '25.00', true)).toContain('LKR 25.00');
  });

  it('explicitly marks a compact open-balance receipt as not proof of full payment', () => {
    const html = renderToStaticMarkup(<BillDocument format="receipt" businessName="Blue Water" settings={defaultBusinessSettings}
      division="Aquarium service" invoiceNumber="BW-001" date="Dec 1, 2026" customer="North tank" site="Lobby"
      status="BALANCE DUE" paymentUnverified={false} items={[]} subtotal="120" invoiceDiscount="0" total="120"
      paidAtIssue="0" outstanding="120" payments={[]} returns={[]} notes="" />);
    expect(html).toContain('not proof of full payment');
    expect(html).toContain('Balance due');
  });
});
