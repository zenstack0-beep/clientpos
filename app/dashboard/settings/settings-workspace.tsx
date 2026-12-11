'use client';

import { useState, type ChangeEvent, type FormEvent } from 'react';
import Image from 'next/image';
import { ImagePlus, Printer, Save, Settings2, Trash2 } from 'lucide-react';
import { businessSettingsSchema, defaultBusinessSettings, type BusinessSettings } from '@/lib/settings/business-settings';
import { commitOfflineOperation } from '@/lib/offline/outbox';

type Props = { userId: string; businessName: string; revision: number; settings: BusinessSettings };
const imageLimit = 300 * 1024;
const escapeHtml = (value: string) => value.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);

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

export function printTestReceipt(businessName: string, settings: BusinessSettings) {
  const popup = window.open('', '_blank', 'popup,width=440,height=720');
  if (!popup) return false;
  const width = settings.paperWidth === '58mm' ? '58mm' : settings.paperWidth === '80mm' ? '80mm' : settings.paperWidth === 'custom' ? `${settings.customRollWidth}mm` : settings.paperWidth === 'a4' ? '210mm' : settings.paperWidth === 'letter' ? '216mm' : '100%';
  const logo = settings.logoDataUrl ? `<img class="logo" src="${settings.logoDataUrl}" alt="">` : '';
  const company = escapeHtml(businessName);
  const footer = escapeHtml(settings.receiptFooter || 'Thank you for your business.');
  const policy = [settings.returnPolicy, settings.warrantyText].filter(Boolean).map(value => `<p>${escapeHtml(value)}</p>`).join('');
  popup.document.open();
  popup.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Print test</title><style>@page{size:auto;margin:0}*{box-sizing:border-box}body{margin:0;padding:${settings.printPadding}mm;font: ${settings.textSize}%/1.4 Arial,sans-serif;color:#182533}main{width:${width};margin:${settings.autoCenter ? '0 auto' : '0'};transform:translate(${settings.shiftRight}mm,${settings.shiftDown}mm);padding-top:${settings.extraTop}mm;padding-bottom:${settings.extraBottom}mm}.logo{display:block;max-width:45mm;max-height:20mm;object-fit:contain;margin:0 auto 3mm}header{text-align:center;border-bottom:1px dashed #89939c;padding-bottom:3mm;margin-bottom:3mm}h1{font-size:1.3em;margin:0}header p,p{margin:2mm 0}table{width:100%;border-collapse:collapse}td{padding:1.5mm 0;vertical-align:top}td:last-child{text-align:right;white-space:nowrap}.total{border-top:1px solid #222;font-weight:bold;padding-top:2mm}footer{text-align:center;border-top:1px dashed #89939c;margin-top:4mm;padding-top:3mm}</style></head><body><main>${logo}<header><h1>${company}</h1>${settings.tagline ? `<p>${escapeHtml(settings.tagline)}</p>` : ''}${settings.phone ? `<p>${escapeHtml(settings.phone)}${settings.additionalPhone ? ` · ${escapeHtml(settings.additionalPhone)}` : ''}</p>` : ''}${settings.address ? `<p>${escapeHtml(settings.address)}</p>` : ''}</header><p>Invoice: TEST-000123</p><p>Date: ${new Date().toLocaleString('en-LK', { timeZone: 'Asia/Colombo' })}</p><table><tr><td>Sample product · 2 × ${escapeHtml(settings.currencySymbol)} 1,250.00</td><td>${escapeHtml(settings.currencySymbol)} 2,500.00</td></tr><tr class="total"><td>Total</td><td>${escapeHtml(settings.currencySymbol)} 2,500.00</td></tr><tr><td>Paid</td><td>${escapeHtml(settings.currencySymbol)} 2,500.00</td></tr></table>${settings.signatureDataUrl ? `<p style="text-align:right"><img src="${settings.signatureDataUrl}" alt="Authorized signature" style="max-width:38mm;max-height:18mm"></p>` : ''}${policy}<footer>${footer}</footer></main><script>window.addEventListener('load',()=>setTimeout(()=>window.print(),250))</script></body></html>`);
  popup.document.close();
  return true;
}

export function BusinessSettingsWorkspace({ userId, businessName: initialBusinessName, revision: initialRevision, settings: initialSettings }: Props) {
  const [businessName, setBusinessName] = useState(initialBusinessName);
  const [revision, setRevision] = useState(initialRevision);
  const [settings, setSettings] = useState<BusinessSettings>({ ...defaultBusinessSettings, ...initialSettings });
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const update = <K extends keyof BusinessSettings>(key: K, value: BusinessSettings[K]) => setSettings(current => ({ ...current, [key]: value }));

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true); setError(''); setNotice('');
    const parsed = businessSettingsSchema.safeParse(settings);
    if (!parsed.success || businessName.trim().length < 2 || businessName.trim().length > 120) {
      setError(parsed.success ? 'Enter a business name between 2 and 120 characters.' : parsed.error.issues[0]?.message || 'Check the settings and try again.');
      setBusy(false); return;
    }
    try {
      const nextRevision = revision + 1;
      const cleanName = businessName.trim();
      const configData = { id: 'main', name: cleanName, settings: parsed.data, revision: nextRevision, updatedAt: Date.now() };
      await commitOfflineOperation({
        operation: { operationId: crypto.randomUUID(), createdByUserId: userId, schemaVersion: 1, kind: 'business.settings', divisionId: 'system', payload: { recordId: 'main', baseRevision: revision, businessName: cleanName, settings: parsed.data } },
        projections: [{ collection: 'business_config', id: 'main', divisionId: 'system', serverRevision: 0, updatedAt: Date.now(), data: configData }]
      });
      setRevision(nextRevision);
      setNotice(navigator.onLine ? 'Saved. Synchronization is in progress.' : 'Saved on this device. It will sync when the connection returns.');
      window.dispatchEvent(new CustomEvent('bw-outbox-pending'));
      window.dispatchEvent(new CustomEvent('bw-local-data-updated'));
      window.dispatchEvent(new CustomEvent('bw-business-settings-updated', { detail: configData }));
    } catch { setError('Settings could not be saved to this device. Check available storage and try again.'); }
    finally { setBusy(false); }
  }

  return <div className="settings-workspace">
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
      <section className="form-panel settings-section"><div className="form-panel-head"><div><h3>Invoice template &amp; printer setup</h3><p>Settings apply to this invoice and the test print preview.</p></div><button type="button" className="outline-button" onClick={() => { if (!printTestReceipt(businessName, settings)) setError('Allow pop-ups for this app to open the test print.'); }}><Printer size={14}/>Test print</button></div>
        <div className="settings-grid">
          <label>Invoice type<select value={settings.invoiceType} onChange={event => update('invoiceType', event.target.value as BusinessSettings['invoiceType'])}><option value="business">Business invoice (A4)</option><option value="thermal">Compact thermal receipt</option></select></label>
          <label>Paper / roll width<select value={settings.paperWidth} onChange={event => update('paperWidth', event.target.value as BusinessSettings['paperWidth'])}><option value="auto">Auto (printer paper)</option><option value="80mm">80 mm thermal</option><option value="58mm">58 mm thermal</option><option value="custom">Custom roll width</option><option value="a4">A4 sheet</option><option value="letter">Letter sheet</option></select></label>
          {settings.paperWidth === 'custom' && <label>Custom roll width (mm)<input type="number" min={40} max={216} value={settings.customRollWidth} onChange={event => update('customRollWidth', Number(event.target.value))}/></label>}
          <label>Print padding (mm)<input type="number" min={0} max={30} value={settings.printPadding} onChange={event => update('printPadding', Number(event.target.value))}/></label>
          <label>Text size (%)<input type="number" min={60} max={160} value={settings.textSize} onChange={event => update('textSize', Number(event.target.value))}/></label>
          <label>Shift right (mm)<input type="number" min={-30} max={30} value={settings.shiftRight} onChange={event => update('shiftRight', Number(event.target.value))}/></label>
          <label>Shift down (mm)<input type="number" min={-30} max={30} value={settings.shiftDown} onChange={event => update('shiftDown', Number(event.target.value))}/></label>
          <label>Extra space at top (mm)<input type="number" min={0} max={100} value={settings.extraTop} onChange={event => update('extraTop', Number(event.target.value))}/></label>
          <label>Extra space at bottom (mm)<input type="number" min={0} max={100} value={settings.extraBottom} onChange={event => update('extraBottom', Number(event.target.value))}/></label>
          <label className="settings-toggle"><input type="checkbox" checked={settings.autoCenter} onChange={event => update('autoCenter', event.target.checked)}/> Auto-center invoice</label>
          <label className="settings-span">Receipt footer<textarea value={settings.receiptFooter} onChange={event => update('receiptFooter', event.target.value)} rows={2} maxLength={500}/></label>
          <label>Return policy<textarea value={settings.returnPolicy} onChange={event => update('returnPolicy', event.target.value)} rows={2} maxLength={500}/></label>
          <label>Warranty text<textarea value={settings.warrantyText} onChange={event => update('warrantyText', event.target.value)} rows={2} maxLength={500}/></label>
        </div>
        <div className="settings-preview"><div className="settings-preview-head"><ImagePlus size={16}/><span>Receipt preview</span><small>Print layout follows your settings</small></div><article style={{ width: settings.paperWidth === '58mm' ? '58mm' : settings.paperWidth === '80mm' ? '80mm' : settings.paperWidth === 'custom' ? `${Math.min(settings.customRollWidth, 160)}mm` : settings.paperWidth === 'a4' ? '210mm' : '340px', margin: settings.autoCenter ? '0 auto' : '0', padding: `${settings.printPadding}mm`, paddingTop: `${settings.printPadding + settings.extraTop}mm`, paddingBottom: `${settings.printPadding + settings.extraBottom}mm`, fontSize: `${settings.textSize}%`, transform: `translate(${settings.shiftRight}mm,${settings.shiftDown}mm)` }}><b>{businessName || 'Business name'}</b>{settings.tagline && <small>{settings.tagline}</small>}{settings.logoDataUrl && <Image src={settings.logoDataUrl} alt="" width={180} height={72} unoptimized/>}{settings.phone && <small>{settings.phone}{settings.additionalPhone ? ` · ${settings.additionalPhone}` : ''}</small>}{settings.email && <small>{settings.email}</small>}{settings.address && <small>{settings.address}</small>}<hr/><span>Invoice: TEST-000123</span><p><span>Sample product · 2 × {settings.currencySymbol} 1,250.00</span><b>{settings.currencySymbol} 2,500.00</b></p><strong>Total <span>{settings.currencySymbol} 2,500.00</span></strong>{settings.returnPolicy && <p>{settings.returnPolicy}</p>}{settings.warrantyText && <p>{settings.warrantyText}</p>}{settings.receiptFooter && <footer>{settings.receiptFooter}</footer>}</article></div>
      </section>
      {(notice || error) && <p className={error ? 'form-error settings-notice' : 'sync-notice settings-notice'} role={error ? 'alert' : 'status'}>{error || notice}</p>}
      <div className="settings-save-bar"><p>Changes are saved locally first and sync automatically when connected.</p><button type="submit" className="primary-link settings-save" disabled={busy}><Save size={15}/>{busy ? 'Saving…' : 'Save business settings'}</button></div>
    </form>
  </div>;
}
