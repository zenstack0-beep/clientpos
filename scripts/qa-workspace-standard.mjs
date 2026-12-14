import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';

const url = new URL(process.env.BW_RESPONSIVE_QA_URL || 'http://127.0.0.1:39132');
assert.ok(url.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(url.hostname), 'Use a seeded local preview only.');
const username = process.env.BW_RESPONSIVE_QA_USERNAME, password = process.env.BW_RESPONSIVE_QA_PASSWORD;
assert.ok(username && password, 'Disposable preview credentials are required.');
const browser = await chromium.launch({headless:true, channel:'chrome'});
const checks = [
  ['/dashboard/staff', [['Add employee','primary'],['Save salary record','primary'],['Apply division','secondary']]],
  ['/dashboard/expenses', [['Apply filters','secondary'],['Save expense','primary']]],
  ['/dashboard/service/fuel', [['Apply filters','secondary'],['Save diesel expense','primary']]],
  ['/dashboard/service', [['Apply filters','secondary']]],
  ['/dashboard/sales', [['Filter','secondary'],['Clear','secondary','link']]],
  ['/dashboard/inventory', [['Filter stock','secondary']]],
  ['/dashboard/suppliers', [[/New supplier/,'primary']]],
  ['/dashboard/pos', [['Find customer','primary']]]
];
let count = 0;
try {
  const ctx = await browser.newContext();
  const response = await ctx.request.post(new URL('/api/auth/login',url).href,{data:{username,password}});
  assert.equal(response.status(),200);
  const page = await ctx.newPage();
  for (const [path,actions] of checks) {
    assert.equal((await page.goto(new URL(path,url).href,{waitUntil:'domcontentloaded'}))?.status(),200);
    await page.locator('.erp-page-slot').waitFor();
    for (const theme of ['light','dark']) {
      // Set the DOM theme in a disposable tab. Never save business settings.
      await page.locator('.erp-app-shell').evaluate((e,t)=>e.dataset.theme=t,theme);
      for (const width of [320,1440]) {
        await page.setViewportSize({width,height:900});
        for (const [name,role,element='button'] of actions) {
          const actual = await page.getByRole(element,{name,exact:typeof name==='string'}).first().evaluate((e) => {
            const shell = e.closest('.erp-app-shell');
            const probe = document.createElement('i');
            shell.append(probe);
            const resolve = (token) => { probe.style.backgroundColor = 'var('+token+')'; return getComputedStyle(probe).backgroundColor; };
            const s = getComputedStyle(e);
            const result = {color:s.backgroundColor, primary:resolve('--workspace-fill'), secondary:resolve('--erp-panel'), radius:s.borderTopLeftRadius, height:e.getBoundingClientRect().height};
            probe.remove();
            return result;
          });
          assert.equal(actual.color, actual[role], path+' '+name+' '+role+' '+theme);
          assert.equal(actual.radius,'10px',path+' '+name+' radius');
          assert.ok(actual.height >= 44,path+' '+name+' touch target');
          count++;
        }
        if(path.endsWith('/pos')) {
          const type = page.getByLabel('Bill discount type',{exact:true});
          assert.equal(await type.inputValue(),'amount');
          assert.ok(await type.evaluate(e=>e.getBoundingClientRect().width>=64),'LKR needs room beside the browser dropdown arrow.');
          count++;
        }
      }
    }
    console.log('Matched '+path);
  }
} finally { await browser.close(); }
console.log('Passed '+count+' workspace style checks');
