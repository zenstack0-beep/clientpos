'use client';

const requestedReceipts = new Set<string>();
const printLoadTimeoutMs = 15_000;
const printAssetTimeoutMs = 1_500;
const printFrameRetentionMs = 10 * 60_000;
type PrintRequest = 'requested' | 'unavailable';

function receiptDocument(html: string, saleId: string, receiptUrl: URL) {
  const source = new DOMParser().parseFromString(html, 'text/html');
  const sale = source.querySelector('[data-pos-print-sale-id]');
  if (sale?.getAttribute('data-pos-print-sale-id') !== saleId || !sale.querySelector('article.invoice-paper')) return null;

  const styles = new Set<string>();
  for (const stylesheet of source.querySelectorAll('link[rel="stylesheet"]')) {
    const href = stylesheet.getAttribute('href');
    if (!href) continue;
    const url = new URL(href, receiptUrl);
    if (url.origin === receiptUrl.origin && url.pathname.startsWith('/_next/static/')) styles.add(url.href);
  }
  if (!styles.size) return null;
  const links = Array.from(styles, href => {
    const tag = document.createElement('link');
    tag.rel = 'stylesheet';
    tag.href = href;
    return tag.outerHTML;
  }).join('');

  // The authorized receipt is already React-escaped. Copy only the receipt
  // subtree, not the application shell, scripts or streaming hydration code.
  sale.querySelectorAll('script, iframe, form, object, embed, link, meta, base').forEach(element => element.remove());
  for (const image of sale.querySelectorAll('img')) image.loading = 'eager';
  return '<!doctype html><html lang="en"><head><meta charset="utf-8">'
    + '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'self\' \'unsafe-inline\'; img-src \'self\' data:; font-src \'self\' data:">'
    + '<title>Sale receipt</title>' + links + '</head><body>'
    + '<div class="erp-app-shell"><main class="erp-main-column"><div class="erp-page-slot"><div class="dashboard-shell invoice-shell">'
    + sale.outerHTML + '</div></div></main></div></body></html>';
}

/**
 * Print the authoritative, saved invoice. Creating a local document avoids
 * opening a popup after checkout has finished, and preserves the app-wide
 * X-Frame-Options: DENY on every authenticated network response.
 */
export async function printSavedReceiptOnce(saleId: string): Promise<PrintRequest> {
  if (requestedReceipts.has(saleId)) return 'requested';
  requestedReceipts.add(saleId);

  const controller = new AbortController();
  const responseTimer = window.setTimeout(() => controller.abort(), printLoadTimeoutMs);
  let printable: string | null;
  try {
    const url = new URL('/dashboard/sales/' + encodeURIComponent(saleId) + '?receiptPrint=1', window.location.origin);
    const result = await fetch(url, { credentials: 'same-origin', cache: 'no-store', redirect: 'error', signal: controller.signal });
    if (!result.ok || !result.headers.get('content-type')?.includes('text/html')) return 'unavailable';
    printable = receiptDocument(await result.text(), saleId, url);
  } catch {
    return 'unavailable';
  } finally { window.clearTimeout(responseTimer); }
  if (!printable) return 'unavailable';

  return new Promise(resolve => {
    const frame = document.createElement('iframe');
    frame.title = 'Saved receipt print document';
    frame.tabIndex = -1;
    frame.setAttribute('aria-hidden', 'true');
    frame.sandbox.add('allow-same-origin', 'allow-modals');
    frame.style.cssText = 'position:fixed;left:-10000px;top:0;width:800px;height:900px;border:0;pointer-events:none';
    frame.srcdoc = printable;

    let loading = true, preparing = false;
    let retentionTimer = 0;
    const tidy = () => {
      window.clearTimeout(retentionTimer);
      frame.remove();
    };
    const unavailable = () => {
      loading = false;
      window.clearTimeout(loadTimer);
      tidy();
      resolve('unavailable');
    };
    const loadTimer = window.setTimeout(unavailable, printLoadTimeoutMs);

    frame.addEventListener('load', async () => {
      if (!loading || preparing) return;
      try {
        const printWindow = frame.contentWindow;
        const printDocument = frame.contentDocument;
        if (!printWindow || !printDocument || printWindow.location.href === 'about:blank') return;
        if (printDocument.querySelector('[data-pos-print-sale-id]')?.getAttribute('data-pos-print-sale-id') !== saleId) { unavailable(); return; }
        preparing = true;

        const assets = [...Array.from(printDocument.images).map(image => image.decode().catch(() => undefined)), printDocument.fonts?.ready];
        let assetTimer = 0;
        try {
          await Promise.race([Promise.allSettled(assets), new Promise(resolveTimeout => { assetTimer = window.setTimeout(resolveTimeout, printAssetTimeoutMs); })]);
        } finally { window.clearTimeout(assetTimer); }
        if (!loading) return;

        loading = false;
        window.clearTimeout(loadTimer);
        // Some engines return from print() before the dialog finishes.
        printWindow.addEventListener('afterprint', () => window.setTimeout(tidy, 0), { once: true });
        retentionTimer = window.setTimeout(tidy, printFrameRetentionMs);
        printWindow.focus();
        printWindow.print();
        resolve('requested');
      } catch {
        unavailable();
      }
    });

    frame.addEventListener('error', unavailable, { once: true });
    try { document.body.appendChild(frame); }
    catch { unavailable(); }
  });
}
