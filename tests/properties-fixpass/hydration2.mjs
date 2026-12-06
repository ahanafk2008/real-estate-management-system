// Hydration trigger probe — mirrors verify.mjs step-by-step with FULL console text.
// usage: node tests/properties-fixpass/hydration2.mjs
import { chromium } from 'playwright';
import { BASE, login, settle } from '../mobile-properties-audit/lib.mjs';

const P_UNLINKED = '00000000-0000-4000-8000-de0000000112';
const P_LINKED = '00000000-0000-0000-0000-000000000303';

const browser = await chromium.launch({ headless: false, args: ['--window-size=1440,960'] });
const cookies = await login(browser);
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
await ctx.addCookies(cookies);
const page = await ctx.newPage();

let buf = [];
page.on('console', (m) => buf.push({ type: m.type(), text: m.text(), loc: m.location()?.url ?? '' }));
page.on('pageerror', (e) => buf.push({ type: 'pageerror', text: String(e?.message ?? e), loc: '' }));

async function step(label, fn) {
  buf = [];
  await fn();
  await page.waitForTimeout(1200);
  const hydr = buf.filter((m) => /hydrat/i.test(m.text));
  const errs = buf.filter((m) => m.type === 'error' || m.type === 'pageerror');
  console.log(`\n### ${label}: total=${buf.length} errors=${errs.length} hydration=${hydr.length}`);
  for (const h of hydr) {
    console.log('--- HYDRATION FULL TEXT START ---');
    console.log(h.text);
    console.log('--- HYDRATION FULL TEXT END ---');
    console.log('loc: ' + h.loc);
  }
  for (const e of errs.filter((x) => !/hydrat/i.test(x.text)).slice(0, 3)) {
    console.log('NON-HYDRATION ERROR: ' + e.text.slice(0, 800));
  }
}

await step('A1 initial goto /properties', async () => {
  await page.goto(`${BASE}/properties`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await settle(page, 'Properties', 30000);
});

await step('A2 search fill + Enter q=DEMO-112', async () => {
  await page.locator('form[role="search"] input[name="q"]').fill('DEMO-112');
  await page.locator('form[role="search"] input[name="q"]').press('Enter');
  await page.waitForURL(/q=DEMO-112/, { timeout: 30000 });
  await settle(page, 'Properties', 30000);
});

await step('A3 goto /properties + Available chip', async () => {
  await page.goto(`${BASE}/properties`, { waitUntil: 'domcontentloaded' });
  await settle(page, 'Properties');
  await page.locator('main a', { hasText: /^Available$/ }).first().click();
  await page.waitForURL(/status=AVAILABLE/, { timeout: 30000 });
  await settle(page, 'Properties');
});

await step('A4 List/Grid toggle', async () => {
  await page.locator('main a[aria-pressed]', { hasText: 'List' }).click();
  await page.waitForURL(/view=list/, { timeout: 30000 });
  await settle(page, 'Properties');
  await page.locator('main a[aria-pressed]', { hasText: 'Grid' }).click();
  await page.waitForURL(/view=grid/, { timeout: 30000 });
  await settle(page, 'Properties');
});

await step('B1 goto detail unlinked', async () => {
  await page.goto(`${BASE}/properties/${P_UNLINKED}`, { waitUntil: 'domcontentloaded' });
  await settle(page, 'Plot DEMO-112', 30000);
});

await step('B2 Back link to /properties', async () => {
  await page.locator('main a', { hasText: /^Back$/ }).first().click();
  await page.waitForURL(/\/properties(\?|$)/, { timeout: 30000 });
  await settle(page, 'Properties', 30000);
});

await step('B3 goto detail unlinked again', async () => {
  await page.goto(`${BASE}/properties/${P_UNLINKED}`, { waitUntil: 'domcontentloaded' });
  await settle(page, 'Plot DEMO-112', 30000);
});

await step('C1 goto /properties/new', async () => {
  await page.goto(`${BASE}/properties/new`, { waitUntil: 'domcontentloaded' });
  await settle(page, 'New Property', 30000);
});

await ctx.close();
await browser.close();
