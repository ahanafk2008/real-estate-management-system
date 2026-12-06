// Hydration probe part 2a — verify steps not in hydration2 (detail sheets).
// usage: node tests/properties-fixpass/hydration3.mjs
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
const sheet = (p) => p.locator('div[role="dialog"]:has(.sheet-panel)');

async function step(label, fn) {
  buf = [];
  await fn();
  await page.waitForTimeout(1500);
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

await step('A5 pagination next + prev', async () => {
  await page.goto(`${BASE}/properties`, { waitUntil: 'domcontentloaded' });
  await settle(page, 'Properties');
  const next = page.locator('main nav a', { hasText: /^Next$/ }).last();
  if (await next.count()) {
    await next.click();
    await page.waitForURL(/page=2/, { timeout: 30000 });
    await settle(page, 'Properties');
    await page.locator('main nav a', { hasText: /^(Prev|Previous)$/ }).last().click();
    await page.waitForURL(/page=1/, { timeout: 30000 }).catch(() => {});
    await settle(page, 'Properties');

await step('B4 PDF sheet open + generate download', async () => {
  await page.goto(`${BASE}/properties/${P_UNLINKED}`, { waitUntil: 'domcontentloaded' });
  await settle(page, 'Plot DEMO-112');
  await page.locator('button', { hasText: 'Generate PDF' }).first().click();
  await page.waitForTimeout(800);
  const pdfSheet = sheet(page).filter({ hasText: /Generate property PDF/i });
  const genBtn = pdfSheet.locator('button', { hasText: /^Generate \(/ }).first();
  if (await genBtn.count()) {
    const dl = page.waitForEvent('download', { timeout: 45000 }).catch(() => null);
    await genBtn.click();
    await dl;
    await page.waitForTimeout(1500);
  }
  await page.keyboard.press('Escape');
  await page.waitForTimeout(500);
});

await step('B5 edit save round-trip + restore', async () => {
  await page.goto(`${BASE}/properties/${P_UNLINKED}`, { waitUntil: 'domcontentloaded' });
  await settle(page, 'Plot DEMO-112', 30000);
  await page.locator('button', { hasText: /^Edit$/ }).first().click();
  await page.locator('#property-edit-form input[name="notes"]').first().waitFor({ state: 'visible', timeout: 10000 });
  const orig = await page.locator('#property-edit-form input[name="notes"]').inputValue();
  await page.locator('#property-edit-form input[name="notes"]').fill('[hydration3 probe] temp notes');
  await sheet(page).locator('button', { hasText: /^Save$/ }).last().click({ timeout: 5000 }).catch(() => {});
  await sheet(page).filter({ hasText: /Edit Property/ }).first().waitFor({ state: 'hidden', timeout: 15000 }).catch(() => {});
  await page.reload({ waitUntil: 'domcontentloaded' });
  await settle(page, 'Plot DEMO-112', 30000);
  await page.locator('button', { hasText: /^Edit$/ }).first().click();
  await page.locator('#property-edit-form input[name="notes"]').first().waitFor({ state: 'visible', timeout: 10000 });
  await page.locator('#property-edit-form input[name="notes"]').fill(orig);
  await sheet(page).locator('button', { hasText: /^Save$/ }).last().click({ timeout: 5000 }).catch(() => {});
  await sheet(page).filter({ hasText: /Edit Property/ }).first().waitFor({ state: 'hidden', timeout: 15000 }).catch(() => {});
  await page.reload({ waitUntil: 'domcontentloaded' });
  await settle(page, 'Plot DEMO-112', 30000);
});

await step('B6 remove sheet open + dismiss', async () => {
  const removeBtn = page.locator('button', { hasText: /^Remove$/ }).first();
  if (await removeBtn.count()) {
    await removeBtn.click({ timeout: 5000 }).catch(() => {});
    await sheet(page).filter({ hasText: /Remove this property/i }).first().waitFor({ state: 'visible', timeout: 10000 }).catch(() => {});
    await page.keyboard.press('Escape');
    await page.waitForTimeout(800);
  }
});

await step('B7 linked detail + BMR link click', async () => {
  await page.goto(`${BASE}/properties/${P_LINKED}`, { waitUntil: 'domcontentloaded' });
  await settle(page, 'Plot 104', 30000);
  const bmrLink = page.locator('main a[href^="/bmrs/"]').first();
  if (await bmrLink.count()) {
    await bmrLink.click();
    await page.waitForTimeout(2500);
    await page.goto(`${BASE}/properties/${P_LINKED}`, { waitUntil: 'domcontentloaded' });
    await settle(page, 'Plot 104');
  }
});

await step('C2 create flow validation + dropdowns', async () => {
  await page.goto(`${BASE}/properties/new`, { waitUntil: 'domcontentloaded' });
  await settle(page, 'New Property', 30000);
  await page.locator('main button', { hasText: /^Create Property$/ }).click();
  await page.waitForTimeout(800);
  await page.locator('button[aria-haspopup="listbox"]').nth(0).click();
  await page.waitForTimeout(400);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
});

await ctx.close();
await browser.close();
console.log('\nDONE hydration3');

  }
});

await step('A6 empty search', async () => {
  await page.goto(`${BASE}/properties?q=zzz-no-such-plot`, { waitUntil: 'domcontentloaded' });
  await settle(page, 'Properties');
});
