'use client';

import styles from './settings-responsive.module.css';
import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import Image from 'next/image';
import { ImagePlus, Printer, Save, Settings2, Trash2 } from 'lucide-react';
import { businessSettingsSchema, defaultBusinessSettings, type BusinessSettings } from '@/lib/settings/business-settings';
import { commitOfflineOperation } from '@/lib/offline/outbox';
import { readSettingsSynchronization, type SettingsSynchronization } from '@/lib/offline/settings-synchronization';
import { useRouter } from 'next/navigation';
import { centeredPopupFeatures } from '@/lib/ui-popup-position';
import { BillDocument } from '../sales/[saleId]/bill-document';
import { billPaperLayout, billPrintPageCss, resolveBillFormat, resolvePrintAlignment } from '../sales/[saleId]/bill-format';

type Props = { userId: string; businessName: string; revision: number; settings: BusinessSettings };
const imageLimit = 300 * 1024;

async function readImage(event: ChangeEvent<HTMLInputElement>, setValue: (value: string) => void, setError: (value: string) => void, maxBytes = imageLimit, label = 'image') {
  const file = event.target.files?.[0];
  if (!file) return;
  event.target.value = '';
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > maxBytes) {
    setError(`Choose a PNG, JPEG, or WebP ${label} smaller than ${Math.floor(maxBytes / 1024)} KB.`);
    event.target.value = '';
    return;
  }
  const reader = new FileReader();
  reader.onload = () => { setValue(typeof reader.result === 'string' ? reader.result : ''); setError(''); };
  reader.onerror = () => setError('This image could not be read.');
  reader.readAsDataURL(file);
}

function printTestBill(sample: HTMLElement | null, settings: BusinessSettings) {
  const bill = sample?.querySelector('article[data-bill-format]');
  if (!bill) return false;
  const popup = window.open('', '_blank', centeredPopupFeatures(window, { width: 760, height: 790 }));
  if (!popup) return false;
  popup.opener = null;
  const doc = popup.document;
  doc.title = 'Printer alignment test — not an issued bill';
  const stylesReady = Array.from(document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')).map(source => {
    const link = doc.createElement('link');
    link.rel = 'stylesheet'; link.href = source.href; link.media = source.media;
    return new Promise<void>(resolve => {
      link.addEventListener('load', () => resolve(), { once: true });
      link.addEventListener('error', () => resolve(), { once: true });
      doc.head.append(link);
    });
  });
  document.head.querySelectorAll('style').forEach(node => doc.head.append(doc.importNode(node, true)));
  const pageStyles = doc.createElement('style');
  pageStyles.textContent = billPrintPageCss(billPaperLayout(resolveBillFormat(settings.invoiceType), settings))
    + '@media print { body { margin: 0; padding: 0; } }';
  doc.head.append(pageStyles);
  const slot = doc.createElement('main');
  slot.className = 'erp-page-slot';
  const printBill = doc.importNode(bill, true);
  printBill.classList.add('invoice-paper');
  slot.append(printBill);
  doc.body.append(slot);
  const ready = Promise.all([...stylesReady, ...Array.from(doc.images, img => img.decode().catch(() => undefined))]);
  void Promise.race([ready, new Promise<void>(resolve => window.setTimeout(resolve, 2500))]).then(() => {
    if (!popup.closed) { popup.focus(); popup.print(); }
  });
  return true;
}

export function BusinessSettingsWorkspace({ userId, businessName: initialBusinessName, revision: initialRevision, settings: initialSettings }: Props) {
  const [businessName, setBusinessName] = useState(initialBusinessName);
  const router = useRouter();
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(initialRevision);
  const [syncStatus, setSyncStatus] = useState<SettingsSynchronization>({ state: 'idle' });
  const [syncChecked, setSyncChecked] = useState(false);
  const trackedOperation = useRef<string | undefined>(undefined);
  const writing = useRef(false);
  const handledRevision = useRef(initialRevision);
  useEffect(() => {
    let active = true;
    let read = 0;
    const refresh = async () => {
      const current = ++read;
      try {
        const status = await readSettingsSynchronization(userId, trackedOperation.current);
        if (!active || current !== read) return;
        setSyncStatus(status);
        if (status.state === 'acknowledged' && status.revision !== undefined) {
          const acknowledgedRevision = status.revision;
          if (acknowledgedRevision > handledRevision.current) {
            handledRevision.current = acknowledgedRevision;
            setRevision(previous => Math.max(previous, acknowledgedRevision));
            router.refresh();
          }
        }
      } catch {
        if (active && current === read) {
          setError('This browser could not verify Settings synchronization. Changes may not have reached the server.');
          setSyncStatus({ state: 'idle' });
        }
      } finally {
        if (active && current === read) setSyncChecked(true);
      }
    };
    const timer = window.setTimeout(() => void refresh(), 0);
    window.addEventListener('bw-local-data-updated', refresh);
    return () => { active = false; window.clearTimeout(timer); window.removeEventListener('bw-local-data-updated', refresh); };
  }, [userId, router]);
  const [settings, setSettings] = useState<BusinessSettings>({ ...defaultBusinessSettings, ...initialSettings });
  const [busy, setBusy] = useState(false);
  const update = <K extends keyof BusinessSettings>(key: K, value: BusinessSettings[K]) => setSettings(current => ({ ...current, [key]: value }));

  const sample = useRef<HTMLDivElement>(null);
  const alignment = resolvePrintAlignment(settings);
  const manual = alignment === 'manual';

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (writing.current || !syncChecked || syncStatus.state === 'pending') return;
    setBusy(true); setError('');
    const parsed = businessSettingsSchema.safeParse(settings);
    if (!parsed.success || businessName.trim().length < 2 || businessName.trim().length > 120) {
      setError(parsed.success ? 'Enter a business name between 2 and 120 characters.' : parsed.error.issues[0]?.message || 'Check the settings and try again.');
      setBusy(false); return;
    }
    writing.current = true;
    try {
      const operationId = crypto.randomUUID();
      const nextRevision = revision + 1;
      const cleanName = businessName.trim();
      const configData = { id: 'main', name: cleanName, settings: parsed.data, revision: nextRevision, updatedAt: Date.now() };
      await commitOfflineOperation({
        operation: { operationId, createdByUserId: userId, schemaVersion: 1, kind: 'business.settings', divisionId: 'system', payload: { recordId: 'main', baseRevision: revision, businessName: cleanName, settings: parsed.data } },
        projections: [{ collection: 'business_config', id: 'main', divisionId: 'system', serverRevision: 0, updatedAt: Date.now(), data: configData }]
      });
      trackedOperation.current = operationId;
      setSyncStatus({ state: 'pending' });
      window.dispatchEvent(new CustomEvent('bw-outbox-pending'));
      window.dispatchEvent(new CustomEvent('bw-local-data-updated'));
      window.dispatchEvent(new CustomEvent('bw-business-settings-updated', { detail: configData }));
    } catch { setError('Settings could not be saved to this device. Check available storage and try again.'); }
    finally { writing.current = false; setBusy(false); }
  }

  return <div className={`settings-workspace ${styles.workspace}`}>
    <div className="module-intro"><div className="module-icon"><Settings2 size={20}/></div><div><p className="eyebrow">WORKSPACE CONFIGURATION</p><h2>Business settings</h2><p>Branding and print preferences save to this device and synchronize automatically.</p></div></div>
    <form className="settings-form" onSubmit={submit}>
      <section className="form-panel settings-section"><div className="form-panel-head"><div><h3>Business identity &amp; receipts</h3><p>These details appear in the workspace header and on printed invoices.</p></div></div>
        <div className="settings-grid">
          <label>Business / POS name<input value={businessName} onChange={event => setBusinessName(event.target.value)} required maxLength={120}/></label>
          <label>Slogan / tagline<input value={settings.tagline} onChange={event => update('tagline', event.target.value)} maxLength={120}/></label>
          <label className="settings-span">Business description<textarea value={settings.description} onChange={event => update('description', event.target.value)} rows={2} maxLength={300}/></label>
          <label>Phone<input value={settings.phone} onChange={event => update('phone', event.target.value)} maxLength={40}/></label>
          <label>Additional phone<input value={settings.additionalPhone} onChange={event => update('additionalPhone', event.target.value)} maxLength={40}/><small>Printed beside the main number.</small></label>
          <label>Email<input type="email" value={settings.email} onChange={event => update('email', event.target.value)} maxLength={254}/></label>
          <label className="settings-span">Address<textarea value={settings.address} onChange={event => update('address', event.target.value)} rows={2} maxLength={300}/></label>
          <label>Invoice / receipt currency symbol<input value={settings.currencySymbol} onChange={event => update('currencySymbol', event.target.value)} maxLength={8}/><small>Display symbol only; stored accounting amounts remain LKR.</small></label>
          <label>Business logo<input type="file" accept="image/png,image/jpeg,image/webp" onChange={event => void readImage(event, value => update('logoDataUrl', value), setError)}/><small>PNG, JPEG, or WebP · up to 300 KB</small></label>
          <div className="settings-image-preview"><span>Logo preview</span>{settings.logoDataUrl ? <><Image src={settings.logoDataUrl} alt="Business logo preview" width={260} height={110} unoptimized/><button type="button" className="outline-button" onClick={() => update('logoDataUrl', '')}><Trash2 size={14}/>Remove</button></> : <p>No logo saved</p>}</div>
          <label>Application favicon<input type="file" accept="image/png,image/jpeg,image/webp" onChange={event => void readImage(event, value => update('faviconDataUrl', value), setError, 48 * 1024, 'icon')}/><small>Shown as the browser tab and app icon · PNG, JPEG, or WebP · up to 48 KB</small></label>
          <div className="settings-image-preview"><span>Favicon preview</span>{settings.faviconDataUrl ? <><Image src={settings.faviconDataUrl} alt="Application favicon preview" width={48} height={48} unoptimized/><button type="button" className="outline-button" onClick={() => update('faviconDataUrl', '')}><Trash2 size={14}/>Remove</button></> : <p>Generated from the business name and theme colour</p>}</div>
          <label>Authorized signature image<input type="file" accept="image/png,image/jpeg,image/webp" onChange={event => void readImage(event, value => update('signatureDataUrl', value), setError)}/><small>Shown on printed documents.</small></label>
          <div className="settings-image-preview"><span>Signature preview</span>{settings.signatureDataUrl ? <><Image src={settings.signatureDataUrl} alt="Authorized signature preview" width={260} height={100} unoptimized/><button type="button" className="outline-button" onClick={() => update('signatureDataUrl', '')}><Trash2 size={14}/>Remove</button></> : <p>No signature saved</p>}</div>
        </div>
      </section>
      <section className="form-panel settings-section"><div className="form-panel-head"><div><h3>Operational defaults</h3><p>These values are applied to new records and checked by the sales service.</p></div></div><div className="settings-grid">
        <label>Invoice prefix<input value={settings.invoicePrefix} onChange={event => update('invoicePrefix', event.target.value)} maxLength={12} pattern="[A-Za-z0-9_-]+" required/><small>Example: {settings.invoicePrefix}-{new Date().getUTCFullYear()}-000001</small></label>
        <label>Purchase prefix<input value={settings.purchasePrefix} onChange={event => update('purchasePrefix', event.target.value)} maxLength={12} pattern="[A-Za-z0-9_-]+" required/><small>Applies to future goods received records.</small></label>
        <label>Default low-stock level<input type="number" min={0} max={9999999999} step="0.001" value={settings.defaultLowStockLevel} onChange={event => update('defaultLowStockLevel', Number(event.target.value))}/><small>Prefills the minimum stock field for new products.</small></label>
        <label>Maximum staff discount (%)<input type="number" min={0} max={100} step="0.1" value={settings.maxCashierDiscountPercent} onChange={event => update('maxCashierDiscountPercent', Number(event.target.value))}/><small>Server-enforced for every account with discount permission (owner and manager by default).</small></label>
        <label>Below-cost sale protection<select value={settings.belowCostPolicy} onChange={event => update('belowCostPolicy', event.target.value as BusinessSettings['belowCostPolicy'])}><option value="manager_approval">Allow owner / manager role approval</option><option value="strict">Strictly block below-cost sales</option></select><small>The approving operator must have owner or manager permission. Cashiers cannot approve.</small></label>
      </div></section>
      <section className="form-panel settings-section"><div className="form-panel-head"><div><h3>Appearance</h3><p>Choose the workspace colour for navigation, buttons, charts, and sign-in. Save to apply it.</p></div></div><div className="settings-grid settings-grid-small">
        <label>Theme colour<span className="settings-color-field"><input type="color" value={settings.themeColor} onChange={event => update('themeColor', event.target.value)}/><input value={settings.themeColor} onChange={event => update('themeColor', event.target.value)} aria-label="Theme colour hex value" pattern="^#[0-9a-fA-F]{6}$"/></span></label>
        <label className="settings-toggle"><input type="checkbox" checked={settings.darkMode} onChange={event => update('darkMode', event.target.checked)}/> Dark mode</label>
      </div></section>
      <section className="form-panel settings-section"><div className="form-panel-head"><div><h3>Invoice template &amp; printer setup</h3><p>The saved invoice type controls every customer bill. The preview below updates before you save.</p></div><button type="button" className="outline-button" onClick={() => { if (!printTestBill(sample.current, settings)) setError('Allow pop-ups for this app to open the test print.'); }}><Printer size={14}/>Test printer alignment</button></div>
        <div className="settings-grid">
          <label>Invoice type<select value={settings.invoiceType} onChange={event => update('invoiceType', event.target.value as BusinessSettings['invoiceType'])}><option value="business">Business invoice (A4)</option><option value="thermal">Compact thermal receipt</option></select></label>
          <label>Printer alignment<select value={alignment} onChange={event => update('printAlignment', event.target.value as BusinessSettings['printAlignment'])}><option value="auto">Auto-align</option><option value="manual">Manual calibration</option></select><small>{manual ? 'Manual controls only affect the printed bill. Use the test print before saving.' : 'Fits the paper size selected in the browser print dialog and centers the bill. For thermal printers choose the actual roll size in the printer driver.'}</small></label>
          {manual && <>
          {settings.invoiceType === 'thermal' ? <label>Thermal roll width<select value={settings.paperWidth === 'a4' || settings.paperWidth === 'letter' ? 'auto' : settings.paperWidth} onChange={event => update('paperWidth', event.target.value as BusinessSettings['paperWidth'])}><option value="auto">Fit selected paper</option><option value="80mm">80 mm thermal</option><option value="58mm">58 mm thermal</option><option value="custom">Custom roll width</option></select></label> : <label>Paper size<input value="A4" readOnly/></label>}
          {settings.invoiceType === 'thermal' && settings.paperWidth === 'custom' && <label>Custom roll width (mm)<input type="number" min={40} max={112} value={settings.customRollWidth} onChange={event => update('customRollWidth', Number(event.target.value))}/></label>}
          <label>Bill size (%)<input type="number" min={65} max={135} value={settings.printScale ?? 100} onChange={event => update('printScale', Number(event.target.value))}/></label>
          <label>Print padding (mm)<input type="number" min={0} max={30} value={settings.printPadding} onChange={event => update('printPadding', Number(event.target.value))}/></label>
          <label>Text size (%)<input type="number" min={60} max={160} value={settings.textSize} onChange={event => update('textSize', Number(event.target.value))}/></label>
          <label>Horizontal offset (mm)<input type="number" min={-30} max={30} value={settings.shiftRight} onChange={event => update('shiftRight', Number(event.target.value))}/><small>Negative moves left; positive moves right.</small></label>
          <label>Vertical offset (mm)<input type="number" min={-30} max={30} value={settings.shiftDown} onChange={event => update('shiftDown', Number(event.target.value))}/><small>Negative moves up; positive moves down.</small></label>
          <label>Extra space at top (mm)<input type="number" min={0} max={100} value={settings.extraTop} onChange={event => update('extraTop', Number(event.target.value))}/></label>
          <label>Extra space at bottom (mm)<input type="number" min={0} max={100} value={settings.extraBottom} onChange={event => update('extraBottom', Number(event.target.value))}/></label>
          <label className="settings-toggle"><input type="checkbox" checked={settings.autoCenter} onChange={event => update('autoCenter', event.target.checked)}/> Auto-center invoice</label>
          </>}
          <label className="settings-span">Receipt footer<textarea value={settings.receiptFooter} onChange={event => update('receiptFooter', event.target.value)} rows={2} maxLength={500}/></label>
          <label>Return policy<textarea value={settings.returnPolicy} onChange={event => update('returnPolicy', event.target.value)} rows={2} maxLength={500}/></label>
          <label>Warranty text<textarea value={settings.warrantyText} onChange={event => update('warrantyText', event.target.value)} rows={2} maxLength={500}/></label>
        </div>
        <div>
          <div className="settings-preview-head"><ImagePlus size={16}/><span>{settings.invoiceType === 'thermal' ? 'Compact thermal receipt' : 'Business invoice'} preview</span><small>Sample layout · Not an issued bill</small></div>
          <div ref={sample} className={styles.invoicePreview}><BillDocument preview format={resolveBillFormat(settings.invoiceType)} businessName={businessName} settings={settings}
            division="Shop" invoiceNumber="SAMPLE" date="Sample date" customer="Sample customer" site="Main counter"
            status="PREVIEW" paymentUnverified={false} items={[{ name: 'Sample item', sku: '', quantity: '1', unitPrice: '0', discountAmount: '0', netAmount: '0' }]}
            subtotal="0" invoiceDiscount="0" total="0" paidAtIssue="0" outstanding="0" payments={[]} returns={[]} notes=""/></div>
        </div>
      </section>
      {syncStatus.state === 'pending' && <p className="sync-notice settings-notice" role="status">Saved on this device only. Waiting for the server to confirm.</p>}
      {syncStatus.state === 'acknowledged' && <p className="sync-notice settings-notice" role="status">Settings confirmed by the server.</p>}
      {(syncStatus.state === 'conflict' || syncStatus.state === 'rejected') && <p className="form-error settings-notice" role="alert">Settings were not synchronized. {syncStatus.reason || 'Reload to review the latest server settings before trying again.'}</p>}
      {error && <p className="form-error settings-notice" role="alert">{error}</p>}
      <div className="settings-save-bar"><p>Changes are saved locally first and sync automatically when connected.</p><button type="submit" className="primary-link settings-save" disabled={busy || !syncChecked || syncStatus.state === 'pending'}><Save size={15}/>{busy ? 'Saving…' : 'Save business settings'}</button></div>
    </form>
  </div>;
}
