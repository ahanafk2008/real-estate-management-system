// TEMP probe 2: reproduce the verify A.list sub-step sequence with full-text
// hydration capture incl. component stack (console args), plus HTML diff.
// usage: node tests/properties-fixpass/probe2.mjs
import { chromium } from 'playwright';
import { BASE, login, settle } from '../mobile-properties-audit/lib.mjs';

const browser = await chromium.launch({ headless: false });
const cookies = await login(browser);
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
await ctx.addCookies(cookies);
const page = await ctx.newPage();

page.on('console', (m) => {
  const t = m.text();
  if (/hydrat/i.test(t)) {
    console.log('=== FULL HYDRATION TEXT (len=' + t.length + ') type=' + m.type() + ' ===');
    console.log(t.slice(0, 10000));
    try {
      const args = m.args();
      console.log('--- nargs=' + args.length + ' ---');
      for (const a of args.slice(0, 6)) {
        const j = await a.jsonValue().catch(() => null);
        console.log('arg: ' + JSON.stringify(j).slice(0, 4000));
      }
    } catch (e) { console.log('args err ' + e); }
    console.log('=== loc: ' + (m.location()?.url ?? '') + ' ===');
  }
});

console.log('goto /properties');
await page.goto(`${BASE}/properties`, { waitUntil: 'domcontentloaded', timeout: 60000 });
await settle(page, 'Properties', 30000);
await page.waitForTimeout(1500);
console.log('search DEMO-112');
await page.locator('form[role="search"] input[name="q"]').fill('DEMO-112');
await page.locator('form[role="search"] input[name="q"]').press('Enter');
await page.waitForURL(/q=DEMO-112/, { timeout: 30000 });
await settle(page, 'Properties', 30000);
await page.waitForTimeout(1500);
console.log('goto /properties again');
await page.goto(`${BASE}/properties`, { waitUntil: 'domcontentloaded' });
await settle(page, 'Properties');
await page.waitForTimeout(1500);
console.log('click Available chip');
await page.locator('main a', { hasText: /^Available$/ }).first().click();
await page.waitForURL(/status=AVAILABLE/, { timeout: 30000 });
await settle(page, 'Properties');
await page.waitForTimeout(1500);
console.log('toggle List then Grid');
await page.locator('main a[aria-pressed]', { hasText: 'List' }).click();
await page.waitForURL(/view=list/, { timeout: 30000 });
await settle(page, 'Properties');
await page.waitForTimeout(1200);
await page.locator('main a[aria-pressed]', { hasText: 'Grid' }).click();
await page.waitForURL(/view=grid/, { timeout: 30000 });
await settle(page, 'Properties');
await page.waitForTimeout(1500);
console.log('goto /properties + pagination');
await page.goto(`${BASE}/properties`, { waitUntil: 'domcontentloaded' });
await settle(page, 'Properties');
await page.waitForTimeout(1200);
const next = page.locator('main nav a', { hasText: /^Next$/ }).last();
if (await next.count()) {
  await next.click();
  await page.waitForURL(/page=2/, { timeout: 30000 });
  await settle(page, 'Properties');
  await page.waitForTimeout(1200);
  await page.locator('main nav a', { hasText: /^(Prev|Previous)$/ }).last().click();
  await page.waitForTimeout(1500);
}
console.log('goto empty search');
await page.goto(`${BASE}/properties?q=zzz-no-such-plot`, { waitUntil: 'domcontentloaded' });
await settle(page, 'Properties');
await page.waitForTimeout(1500);
console.log('--- done ---');
await browser.close();
