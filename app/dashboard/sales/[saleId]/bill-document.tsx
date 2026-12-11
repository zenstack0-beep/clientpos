import Decimal from 'decimal.js';
import Image from 'next/image';
import type { CSSProperties } from 'react';
import type { BusinessSettings } from '@/lib/settings/business-settings';
import { billPaperLayout, billPrintPageCss, type BillFormat } from './bill-format';
import styles from './bill-document.module.css';

type BillItem = { name: string; sku: string; quantity: string; unitPrice: string; discountAmount: string; netAmount: string };
type BillActivity = { id: string; label: string; amount: string; status?: string };
type Props = {
  format: BillFormat; businessName: string; settings: BusinessSettings; division: string; invoiceNumber: string;
  date: string; customer: string; site: string; jobNumber?: string; status: string; paymentUnverified: boolean;
  items: BillItem[]; subtotal: string; invoiceDiscount: string; total: string; paidAtIssue: string; outstanding: string;
  payments: BillActivity[]; returns: BillActivity[]; notes: string; preview?: boolean;
};

const quantity = (value: string) => new Decimal(value).toFixed().replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
const amount = (value: string) => new Decimal(value).toFixed(2).replace(/\B(?=(?:\d{3})+\.)/g, ',');
const customerActivityLabel = (value: string) => value === 'unverified' ? 'Recorded' : value.replaceAll('_', ' ').replace(/^./, first => first.toUpperCase());

export function BillDocument({ format, businessName, settings, division, invoiceNumber, date, customer, site, jobNumber, status, paymentUnverified, items, subtotal, invoiceDiscount, total, paidAtIssue, outstanding, payments, returns, notes, preview = false }: Props) {
  const receipt = format === 'receipt';
  const customerStatus = paymentUnverified ? 'PAYMENT RECORDED' : status;
  const layout = billPaperLayout(format, settings);
  const money = (value: string) => `${settings.currencySymbol} ${amount(value)}`;
  const combinedDiscount = items.reduce((sum, item) => sum.plus(item.discountAmount), new Decimal(0));
  const itemDiscount = Decimal.max(0, combinedDiscount.minus(invoiceDiscount));
  const itemsSubtotal = new Decimal(subtotal).plus(itemDiscount).toFixed(2);
  const style = {
    '--bill-width': layout.previewWidth, '--bill-padding': layout.padding, '--bill-accent': settings.themeColor,
    '--bill-print-max': layout.maxWidth, '--bill-print-scale': layout.scale, '--bill-type-scale': layout.textFactor,
    '--bill-offset-x': `${layout.offsetX}mm`, '--bill-offset-y': `${layout.offsetY}mm`,
    '--bill-offset-reserve': `${Math.abs(layout.offsetX) * 2}mm`,
    '--bill-offset-top': `${Math.max(layout.offsetY, 0)}mm`, '--bill-offset-bottom': `${Math.max(-layout.offsetY, 0)}mm`,
    '--bill-top': `${layout.top}mm`, '--bill-bottom': `${layout.bottom}mm`, '--bill-center': layout.center ? 'auto' : '0'
  } as CSSProperties;
  const contacts = [settings.phone, settings.additionalPhone, settings.email].filter(Boolean);

  return <>
    {!preview && <style media="print">{billPrintPageCss(layout)}</style>}
    <article className={`${preview ? "" : "invoice-paper"} ${styles.bill} ${receipt ? styles.receipt : styles.invoice}`} data-bill-format={format} data-print-alignment={layout.alignment} style={style} aria-label={receipt ? 'Sale receipt' : 'Invoice'}>
      <header className={styles.header}>
        <div className={styles.brand}>
          {settings.logoDataUrl && <Image className={styles.logo} src={settings.logoDataUrl} alt="" width={260} height={140} unoptimized/>}
          <div>
            <p className={styles.kicker}>{division}</p>
            <h1>{businessName}</h1>
            {settings.tagline && !receipt && <p>{settings.tagline}</p>}
            {settings.address && <address>{settings.address}</address>}
            {contacts.length > 0 && <p>{contacts.join(' · ')}</p>}
          </div>
        </div>
        <div className={styles.identity}>
          <h2>{receipt ? 'Receipt' : 'Invoice'}</h2>
          <p>{invoiceNumber}</p>
          <span className={styles.badge} data-paid={customerStatus === 'PAID'}>{customerStatus}</span>
        </div>
      </header>

      <dl className={styles.details}>
        <div><dt>{receipt ? 'Customer' : 'Bill to'}</dt><dd>{customer}</dd></div>
        <div><dt>Issued</dt><dd>{date}</dd></div>
        <div><dt>{jobNumber ? 'Service site' : 'Location'}</dt><dd>{site}</dd></div>
        {jobNumber && <div><dt>Service job</dt><dd>{jobNumber}</dd></div>}
      </dl>
      {!preview && receipt && new Decimal(outstanding).gt(0) && <p className={styles.notice}>
        This receipt shows the sale. It is not proof of full payment while a balance is due.
      </p>}

      {receipt ? <section className={styles.receiptItems} aria-label="Receipt items">
        <h3>Items</h3>
        <ul>{items.map((item, index) => <li key={index}>
          <div><strong>{item.name}</strong><small>{quantity(item.quantity)} × {money(item.unitPrice)}{new Decimal(item.discountAmount).gt(0) ? ` • Discount ${money(item.discountAmount)}` : ''}</small></div>
          <b>{money(item.netAmount)}</b>
        </li>)}</ul>
      </section> : <div className={styles.tableWrap}>
        <table className={styles.table}>
          <caption className={styles.srOnly}>Invoice items</caption>
          <thead><tr><th scope="col">Item / description</th><th scope="col">Qty</th><th scope="col">Unit price</th><th scope="col">Discount</th><th scope="col">Line total</th></tr></thead>
          <tbody>{items.map((item, index) => <tr key={index}>
            <th scope="row">{item.name}{item.sku && <small>{item.sku}</small>}</th><td>{quantity(item.quantity)}</td><td>{money(item.unitPrice)}</td>
            <td>{new Decimal(item.discountAmount).isZero() ? '—' : money(item.discountAmount)}</td><td>{money(item.netAmount)}</td>
          </tr>)}</tbody>
        </table>
      </div>}

      <div className={styles.summary}>
        <div className={styles.activity}>
          {payments.length > 0 && <section><h3>Payment activity</h3><ul>{payments.map(row => <li key={row.id}><div>{row.label}{row.status && <small>{customerActivityLabel(row.status)}</small>}</div><b>{money(row.amount)}</b></li>)}</ul></section>}
          {returns.length > 0 && <section><h3>Returns and credits</h3><ul>{returns.map(row => <li key={row.id}><div>{row.label}{row.status && <small>{customerActivityLabel(row.status)}</small>}</div><b>{money(row.amount)}</b></li>)}</ul></section>}
        </div>
        <dl className={styles.totals}>
          <div><dt>Items subtotal</dt><dd>{money(itemsSubtotal)}</dd></div>
          {itemDiscount.gt(0) && <div><dt>Item discounts</dt><dd>− {money(itemDiscount.toFixed(2))}</dd></div>}
          {new Decimal(invoiceDiscount).gt(0) && <div><dt>Invoice discount</dt><dd>− {money(invoiceDiscount)}</dd></div>}
          <div className={styles.grand}><dt>Total</dt><dd>{money(total)}</dd></div>
          {new Decimal(paidAtIssue).gt(0) && <div><dt>Payment recorded at issue</dt><dd>{money(paidAtIssue)}</dd></div>}
          <div className={styles.balance}><dt>Balance due</dt><dd>{money(outstanding)}</dd></div>
        </dl>
      </div>
      {(notes || settings.returnPolicy || settings.warrantyText || (!receipt && settings.signatureDataUrl)) && <section className={styles.terms}>
        {!!notes && <div><h3>Notes</h3><p>{notes}</p></div>}
        {!!settings.returnPolicy && <div><h3>Returns</h3><p>{settings.returnPolicy}</p></div>}
        {!!settings.warrantyText && <div><h3>Warranty</h3><p>{settings.warrantyText}</p></div>}
        {!receipt && settings.signatureDataUrl && <div className={styles.signature}><Image src={settings.signatureDataUrl} alt="Authorized signature" width={300} height={128} unoptimized/><small>Authorized signature</small></div>}
      </section>}
      <footer className={styles.footer}>{settings.receiptFooter || 'Thank you for your business.'}</footer>
    </article>
  </>;
}
