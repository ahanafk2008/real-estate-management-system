// Focused capture of React hydration mismatches (full text, untruncated).
// usage: node tests/properties-fixpass/hydration.mjs [subset]
//        subset: pages | detail | extended (default: all)
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BASE, login } from '../mobile-properties-audit/lib.mjs';

const OUT = path.dirname(fileURLToPath(import.meta.url));
const only = process.argv[2] ?? 'all';

const PAGES = [
  '/properties',
  '/properties/00000000-0000-4000-8000-de0000000112',
  '/properties/00000000-0000-0000-0000-000000000303',
  '/projects',
  '/dashboard',
  '/bmrs',
  '/properties/new',
];

const browser = await chromium.launch({ headless: false });
const cookies = await login(browser);
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
await ctx.addCookies(cookies);
const page = await ctx.newPage();

const found = {};
if (only === 'all' || only === 'pages') {
for (const p of PAGES) {
  const msgs = [];
  const onConsole = (m) => {
    if (m.type() === 'error' || /hydrat/i.test(m.text())) msgs.push(m.text());
  };
  page.on('console', onConsole);
  await page.goto(BASE + p, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(3500);
  page.off('console', onConsole);
  const hydr = msgs.filter((t) => /hydrat/i.test(t));
  found[p] = { errors: msgs.length, hydration: hydr.length, samples: hydr.slice(0, 1) };
  console.log(`\n=== ${p}: console errors=${msgs.length} hydration=${hydr.length} ===`);
  for (const t of msgs.slice(0, 2)) console.log(t.slice(0, 2500));
}

fs.writeFileSync(path.join(OUT, 'hydration.json'), JSON.stringify(found, null, 1));
}

// ---- full hydrat* args via JS handles (hydration errors log a component
// stack + offending element markup through EXTRA console args, which
// msg.text() truncates to "%c%s%c…" style format strings) ----
if (only === 'all' || only === 'detail') {
const DETAIL = '/properties/00000000-0000-4000-8000-de0000000112';
const captured = [];
const onDetail = (m) => {
  if (!/hydrat/i.test(m.text())) return;
  const parts = [];
  for (const a of m.args()) {
    parts.push(a.jsonValue().then((v) => (typeof v === 'string' ? v : JSON.stringify(v))).catch(() => '<unserializable>'));
  }
  captured.push(Promise.all(parts).then((resolved) => resolved.join('\n--- arg ---\n').slice(0, 12000)));
};
page.on('console', onDetail);
await page.goto(BASE + DETAIL, { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForTimeout(3500);
page.off('console', onDetail);
console.log(`\n=== detail full-arg hydration captures: ${captured.length} ===`);
for (const p of captured.slice(0, 2)) console.log(await p);
}

// ---- scenario: interact immediately after domcontentloaded ----
if (only === 'all' || only === 'extended') {
async function capture(label, fn) {
  const msgs = [];
  const onConsole = (m) => msgs.push({ type: m.type(), text: m.text() });
  page.on('console', onConsole);
  await fn();
  page.off('console', onConsole);
  const hydr = msgs.filter((m) => /hydrat/i.test(m.text));
  console.log(`\n=== ${label}: hydration=${hydr.length} ===`);
  for (const h of hydr.slice(0, 2)) console.log(h.text.slice(0, 3000));
  return hydr;
}

const scen = {};
scen.searchImmediate = await capture('interact-immediately: search on /properties', async () => {
  await page.goto(`${BASE}/properties`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.locator('form[role="search"] input[name="q"]').fill('DEMO-112');
  await page.locator('form[role="search"] input[name="q"]').press('Enter');
  await page.waitForTimeout(3000);
});
scen.clientNavFilters = await capture('client-side nav: status chips + view toggle', async () => {
  await page.goto(`${BASE}/properties`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.locator('main a', { hasText: /^Available$/ }).first().click();
  await page.waitForTimeout(600);
  await page.locator('main a[aria-pressed]', { hasText: 'List' }).click();
  await page.waitForTimeout(600);
  await page.locator('main a[aria-pressed]', { hasText: 'Grid' }).click();
  await page.waitForTimeout(2000);
});
scen.editSaveRefresh = await capture('edit save (router.refresh) on detail', async () => {
  await page.goto(`${BASE}/properties/00000000-0000-4000-8000-de0000000112`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(1500);
  await page.locator('button', { hasText: /^Edit$/ }).first().click();
  await page.waitForTimeout(800);
  await page.locator('#property-edit-form input[name="notes"]').fill('Quiet block, adjacent to green zone.');
  await page.locator('div[role="dialog"]:has(.sheet-panel) button', { hasText: /^Save$/ }).last().click();
  await page.waitForTimeout(3000);
});
fs.writeFileSync(path.join(OUT, 'hydration-scenarios.json'), JSON.stringify(scen, null, 1));
} // extended scenarios

await browser.close();
