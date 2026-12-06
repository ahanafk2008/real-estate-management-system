// One-off: reproduce the verify.mjs A.list navigation sequence and capture
// FULL hydration mismatch text + React's %s args (untruncated), plus the
// AppShell header fingerprint (SSR vs client) to locate the mismatch.
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BASE, login, settle } from '../mobile-properties-audit/lib.mjs';

const OUT = path.dirname(fileURLToPath(import.meta.url));
const browser = await chromium.launch({ headless: false, args: ['--window-size=1440,960'] });
const cookies = await login(browser);
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
await ctx.addCookies(cookies);
const page = await ctx.newPage();

const msgs = [];
page.on('console', async (m) => {
  if (!/hydrat/i.test(m.text())) return;
  const args = [];
  for (const a of m.args()) {
    try { args.push(await a.jsonValue()); }
    catch { args.push('[unserializable]'); }
  }
  msgs.push({ text: m.text(), args });
});

// Mirror verify.mjs A.list exactly: goto + settle + search submit + chip nav
await page.goto(`${BASE}/properties`, { waitUntil: 'domcontentloaded', timeout: 60000 });
await settle(page, 'Properties', 30000);
await page.locator('form[role="search"] input[name="q"]').fill('DEMO-112');
await page.locator('form[role="search"] input[name="q"]').press('Enter');
await page.waitForURL(/q=DEMO-112/, { timeout: 30000 });
await settle(page, 'Properties', 30000);
await page.goto(`${BASE}/properties`, { waitUntil: 'domcontentloaded' });
await settle(page, 'Properties');
await page.waitForTimeout(2500);

console.log('captured=' + msgs.length);
const out = [];
for (const m of msgs) {
  console.log('---TEXT---');
  console.log(m.text.slice(0, 2000));
  console.log('---ARG0 (diff, first 6000 chars)---');
  console.log(String(m.args[0] ?? '').slice(0, 6000));
  console.log('---ARG1 (component stack, first 6000 chars)---');
  console.log(String(m.args[1] ?? '').slice(0, 6000));
  out.push({ text: m.text.slice(0, 2000), arg0: String(m.args[0] ?? '').slice(0, 8000), arg1: String(m.args[1] ?? '').slice(0, 8000) });
}
fs.writeFileSync(path.join(OUT, 'hydration-diff.json'), JSON.stringify(out, null, 1));

// Header fingerprint: SSR HTML vs live DOM (attributes that commonly differ)
const fp = await page.evaluate(() => {
  const header = document.querySelector('header');
  const search = document.querySelector('form[role="search"]');
  return {
    headerClass: header?.className ?? null,
    searchHTML: search?.outerHTML?.slice(0, 1500) ?? null,
    url: location.href,
  };
});
console.log('---HEADER-FP---');
console.log(JSON.stringify(fp, null, 1));
await browser.close();

