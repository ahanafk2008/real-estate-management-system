// TEMP probe: capture ONE full untruncated hydration warning + the digest.
// usage: node tests/properties-fixpass/probe-hydration.mjs
import { chromium } from 'playwright';
import { BASE, login } from '../mobile-properties-audit/lib.mjs';

const browser = await chromium.launch({ headless: false });
const cookies = await login(browser);
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
await ctx.addCookies(cookies);
const page = await ctx.newPage();

page.on('console', (m) => {
  const t = m.text();
  if (/hydrat/i.test(t)) {
    console.log('=== FULL HYDRATION TEXT (len=' + t.length + ') ===');
    console.log(t.slice(0, 8000));
    console.log('=== loc: ' + (m.location()?.url ?? '') + ' ===');
  }
});
// React 19 logs the component stack / attribute diff via console.error with formatting args
page.on('console', (m) => {
  if (m.type() === 'error' && !/hydrat/i.test(m.text())) {
    console.log('--- other error (len=' + m.text().length + ') ---');
    console.log(m.text().slice(0, 3000));
  }
});

await page.goto(`${BASE}/properties`, { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForTimeout(2500);
console.log('--- step 1: initial load done, now search ---');
await page.locator('form[role="search"] input[name="q"]').fill('DEMO-112');
await page.locator('form[role="search"] input[name="q"]').press('Enter');
await page.waitForURL(/q=DEMO-112/, { timeout: 30000 });
await page.waitForTimeout(2500);
console.log('--- done ---');
await browser.close();
