// Repro of verify.mjs A.list composite — one sink across the exact sequence,
// printing FULL hydration text to identify the component.
// usage: node tests/properties-fixpass/hydration4.mjs
import { chromium } from 'playwright';
import { BASE, login, settle } from '../mobile-properties-audit/lib.mjs';

const browser = await chromium.launch({ headless: false, args: ['--window-size=1440,960'] });
const cookies = await login(browser);
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
await ctx.addCookies(cookies);
const page = await ctx.newPage();

const buf = [];
page.on('console', (m) => buf.push({ type: m.type(), text: m.text(), loc: m.location()?.url ?? '' }));
page.on('pageerror', (e) => buf.push({ type: 'pageerror', text: String(e?.message ?? e).slice(0, 3000), loc: '' }));

function dump(label) {
  const hydr = buf.filter((m) => /hydrat/i.test(m.text));
  const errs = buf.filter((m) => m.type === 'error' || m.type === 'pageerror');
  console.log(`\n### ${label}: total=${buf.length} errors=${errs.length} hydration=${hydr.length}`);
  for (const h of hydr) {
    console.log('--- HYDRATION FULL TEXT START ---');
    console.log(h.text);
    console.log('--- HYDRATION FULL TEXT END ---');
    console.log('loc: ' + h.loc);
  }
}

await page.goto(`${BASE}/properties`, { waitUntil: 'domcontentloaded', timeout: 60000 });
await settle(page, 'Properties', 30000);
dump('after initial goto');
await page.locator('form[role="search"] input[name="q"]').fill('DEMO-112');
await page.locator('form[role="search"] input[name="q"]').press('Enter');
await page.waitForURL(/q=DEMO-112/, { timeout: 30000 });
await settle(page, 'Properties', 30000);
dump('after search');
await page.goto(`${BASE}/properties`, { waitUntil: 'domcontentloaded' });
await settle(page, 'Properties');
await page.locator('main a', { hasText: /^Available$/ }).first().click();
await page.waitForURL(/status=AVAILABLE/, { timeout: 30000 });
await settle(page, 'Properties');
dump('after chip');
await page.locator('main a[aria-pressed]', { hasText: 'List' }).click();
await page.waitForURL(/view=list/, { timeout: 30000 });
await settle(page, 'Properties');
await page.locator('main a[aria-pressed]', { hasText: 'Grid' }).click();
await page.waitForURL(/view=grid/, { timeout: 30000 });
await settle(page, 'Properties');
dump('after toggles');
await page.goto(`${BASE}/properties`, { waitUntil: 'domcontentloaded' });
await settle(page, 'Properties');
const next = page.locator('main nav a', { hasText: /^Next$/ }).last();
if (await next.count()) {
  await next.click();
  await page.waitForURL(/page=2/, { timeout: 30000 });
  await settle(page, 'Properties');
  dump('after page 2');
  await page.locator('main nav a', { hasText: /^(Prev|Previous)$/ }).last().click();
  await page.waitForURL(/page=1/, { timeout: 30000 }).catch(() => {});
  await settle(page, 'Properties');
  dump('after back to page 1');
}
await page.goto(`${BASE}/properties?q=zzz-no-such-plot`, { waitUntil: 'domcontentloaded' });
await settle(page, 'Properties');
dump('after empty search');

await ctx.close();
await browser.close();
console.log('\nDONE hydration4');
