/**
 * Local-only responsive smoke test. Point at an isolated seeded Blue Water
 * preview and provide its test credentials. No records are created or posted.
 */
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';

const target = new URL(process.env.BW_RESPONSIVE_QA_URL || 'http://localhost:39130');
assert.ok(['localhost', '127.0.0.1'].includes(target.hostname) && target.protocol === 'http:', 'Use a local demo server only.');
const username = process.env.BW_RESPONSIVE_QA_USERNAME, password = process.env.BW_RESPONSIVE_QA_PASSWORD;
assert.ok(username && password, 'Set the disposable preview credentials from your local test setup.');
const screens = [
  ['dashboard', '/dashboard'], ['pos', '/dashboard/pos'], ['sales', '/dashboard/sales'],
  ['farm', '/dashboard/farm'], ['service', '/dashboard/service'], ['products', '/dashboard/products'],
  ['inventory', '/dashboard/inventory'], ['stock-transfers', '/dashboard/inventory/transfers'], ['stock-adjustments', '/dashboard/inventory/adjustments'],
  ['purchases', '/dashboard/purchases'], ['suppliers', '/dashboard/suppliers'], ['customers', '/dashboard/customers'],
  ['cash-registers', '/dashboard/cash-registers'], ['expenses-shop', '/dashboard/expenses?division=aquarium-shop'],
  ['expenses-farm', '/dashboard/expenses?division=fish-farm'], ['expenses-service', '/dashboard/expenses?division=aquarium-service'],
  ['service-calendar', '/dashboard/service/calendar'], ['service-contracts', '/dashboard/service/contracts'],
  ['service-invoices', '/dashboard/service/invoices'], ['service-locations', '/dashboard/service/locations'], ['service-diesel', '/dashboard/service/fuel'],
  ['staff', '/dashboard/staff'], ['users', '/dashboard/users'], ['settings', '/dashboard/settings'],
  ['login', '/login'], ['setup', '/setup'], ['offline', '/offline']
];
for (const [label, env, path] of [
  ['invoice', 'BW_QA_SALE_ID', '/dashboard/sales/'], ['customer-details', 'BW_QA_CUSTOMER_ID', '/dashboard/customers/'],
  ['supplier-details', 'BW_QA_SUPPLIER_ID', '/dashboard/suppliers/'], ['purchase-invoice', 'BW_QA_PURCHASE_ID', '/dashboard/purchases/'],
  ['salary-slip', 'BW_QA_SALARY_ID', '/dashboard/staff/slips/']
]) if (process.env[env]) screens.push([label, path + encodeURIComponent(process.env[env])]);
const sizes = [[320, 780], [390, 844], [768, 1024], [1024, 768], [1440, 900]];
const wanted = process.argv.slice(2);
const selected = screens.filter(([name]) => !wanted.length || wanted.includes(name));
const browser = await chromium.launch({ headless: true, channel: process.env.BW_RESPONSIVE_QA_BROWSER || 'chrome' });
let checks = 0;
const failures = [];
try {
  const context = await browser.newContext();
  const publicContext = await browser.newContext();
  const login = await context.request.post(new URL('/api/auth/login', target).href, { data: { username, password }, timeout: 120000 });
  assert.equal(login.status(), 200, 'The preview login must work.');
  async function probe([name, path]) {
    const isPublic = ['login', 'setup', 'offline'].includes(name);
    const page = await (isPublic ? publicContext : context).newPage();
    page.setDefaultTimeout(12000);
    try {
      const response = await page.goto(new URL(path, target).href, { waitUntil: 'domcontentloaded', timeout: 120000 });
      assert.equal(response?.status(), 200, 'Page did not load.');
      if (!isPublic) {
        await page.locator('.erp-page-slot').waitFor({timeout:25000});
        assert.ok(new URL(page.url()).pathname.startsWith('/dashboard'), 'Dashboard page redirected.');
      }
      await page.evaluate(() => document.fonts.ready);
      for (const [width, height] of sizes) {
        await page.setViewportSize({width,height});
        const geometry = await page.evaluate(() => {
          const width = document.documentElement.clientWidth;
          const ignored = '.table-wrap, .statement-table, .invoice-table, [class*="tableWrap"], [class*="tableScroll"], .pos-product-grid, [class*="calendarGrid"], [data-layout-scroll]';
          const clipping = [];
          const hidden = e => !e.getClientRects().length || getComputedStyle(e).visibility === 'hidden' || e.getBoundingClientRect().width < 2;
          const candidates = document.querySelectorAll('main :is(button,select,input,textarea,summary,.primary-link,.outline-button,.form-panel,.dashboard-top,.pos-product-card,.bw-overview-kpi,.service-job-card), .erp-toolbar, .erp-mobile-navigation');
          for (const e of candidates) {
            if (hidden(e) || e.closest(ignored) || e.closest('nextjs-portal')) continue;
            const r = e.getBoundingClientRect();
            if (r.right > width + 2 || r.left < -2) clipping.push({type:e.tagName, label:(e.getAttribute('aria-label') || e.textContent || e.className || '').trim().slice(0,70), r: Math.round(r.right), l: Math.round(r.left)});
          }
          const overlaps=[];
          for (const group of document.querySelectorAll('main :is(.dashboard-actions,.bw-finance-presets,.pos-payment-row,.pos-customer-search,.form-panel-head,.inventory-compact-actions,.inventory-filter-actions,.inventory-filter-fields)')) {
            const entries = Array.from(group.children).filter(e=>!hidden(e)).map(e=>e.getBoundingClientRect());
            if (entries.some((a,i)=>entries.slice(i+1).some(b=>Math.min(a.right,b.right)-Math.max(a.left,b.left)>3 && Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>3))) overlaps.push(group.className);
          }
          return { overflow: Math.max(0,document.documentElement.scrollWidth-width), clipping:clipping.slice(0,7), overlaps };
        });
        checks++;
        if (geometry.overflow > 2 || geometry.clipping.length || geometry.overlaps.length) failures.push({name,width,...geometry});
      }
      if (name === 'pos' && process.env.BW_QA_CATEGORY) {
        const label = process.env.BW_QA_CATEGORY;
        await page.setViewportSize({width:320,height:780});
        const picker=page.locator('.bw-pos-category-mobile');
        await picker.locator('summary').click();
        const option=picker.getByRole('button',{name:label,exact:true});
        await option.waitFor();
        const fits=await option.evaluate(el=>el.scrollWidth<=el.clientWidth+1 && el.getBoundingClientRect().height>=44);
        assert.ok(fits,'Long category not fully visible on 320px');
        await option.click();
        assert.equal(await picker.locator('summary').innerText(),label);
        const cards=page.locator('.pos-product-grid .pos-product-card');
        assert.ok(await cards.count()>0,'Selected category has no matching product');
        assert.ok(await cards.first().evaluate(el=>el.scrollWidth<=el.clientWidth+1),'Filtered card clips horizontally');
      }
      console.log(`Checked ${name}: ${sizes.length} viewports`);
    } catch (error) {
      failures.push({name,error:String(error.message || error).split('\n')[0]});
    } finally { await page.close(); }
  }
  for (let i=0;i<selected.length;i+=2) await Promise.all(selected.slice(i,i+2).map(probe));
} finally { await browser.close(); }
console.log(JSON.stringify({checks,failures},null,2));
if(failures.length)process.exitCode=1;
