// Properties DESKTOP regression — 1280x720 and 1920x1080 (mouse, non-mobile).
// Surfaces: list (grid/list/search/filter/pagination) + detail + edit dialog.
// Read-only.
// usage: node sweep-desktop.mjs
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { BASE, P_UNLINKED, P_LINKED, DESKTOP, login, settle, shot, writeJson, readJson, OUT } from './lib.mjs';
import { measureFn } from './measure.mjs';
import { detailFactsFn, dialogFactsFn } from './probe.mjs';

const COOKIE_FILE = path.join(OUT, '_cookies.json');
const browser = await chromium.launch({ headless: false });
const ctx0 = await browser.newContext({ viewport: { width: 1280, height: 800 } });
let cookies;
if (fs.existsSync(COOKIE_FILE)) cookies = JSON.parse(fs.readFileSync(COOKIE_FILE, 'utf8'));
else { cookies = await login(browser); fs.writeFileSync(COOKIE_FILE, JSON.stringify(cookies)); }
await ctx0.close();

const results = readJson('sweep-desktop-results.json', { stage: 'desktop', base: {}, problems: [], generatedAt: null });
results.problems = [];
results.base = {};

const problemsFor = (m, name) => {
  const p = [];
  if (m.docOverflow > 1) p.push(`${name}:doc-overflow:${m.docOverflow}`);
  if (m.siteOverflow.length) p.push(`${name}:site-overflow:${JSON.stringify(m.siteOverflow.slice(0, 3))}`);
  if (m.offscreenControls.length) p.push(`${name}:offscreen-controls:${JSON.stringify(m.offscreenControls.slice(0, 4))}`);
  if (m.clippedControls.length) p.push(`${name}:clipped-controls:${JSON.stringify(m.clippedControls.slice(0, 3))}`);
  return p;
};

const DESKTOP_VIEWPORTS = [[1280, 800], [1536, 864], [1280, 720], [1920, 1080]];

for (const [w, h] of DESKTOP_VIEWPORTS) {
  const key = `${w}x${h}`;
  const ctx = await browser.newContext({ viewport: { width: w, height: h } });
  await ctx.addCookies(cookies);
  const page = await ctx.newPage();
  const rec = { viewport: key, orientation: 'desktop', problems: [] };
  try {
    // list grid
    await page.goto(BASE + '/properties', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await settle(page, 'Properties');
    rec.grid = { facts: await page.evaluate(() => ({
      cards: document.querySelectorAll('main a[href^="/properties/"]:not([href="/properties/new"])').length,
      subtitle: (() => { const ps = [...document.querySelectorAll('main p')]; const p = ps.find((x) => /plots? across/.test(x.textContent)); return p ? p.textContent.trim() : null; })(),
      paginationText: (() => { const nav = document.querySelector('main nav'); return nav ? nav.innerText.replace(/\s+/g, ' ').trim().slice(0, 80) : null; })(),
    })), m: await page.evaluate(measureFn, { vw: w, vh: h }) };
    rec.grid.screenshot = await shot(page, `desktop-grid-${key}.png`, false);
    if (rec.grid.facts.cards !== 50) rec.problems.push(`grid:cards=${rec.grid.facts.cards}`);
    for (const p of problemsFor(rec.grid.m, 'grid')) rec.problems.push(p);

    // search hit + miss
    await page.goto(BASE + '/properties?q=DEMO-112', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await settle(page, 'Properties');
    const hits = await page.locator('main a[href^="/properties/"]:not([href="/properties/new"])').count();
    if (hits !== 1) rec.problems.push(`search:hits=${hits}`);
    await page.goto(BASE + '/properties?q=zzz-no-such-plot', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await settle(page, 'Properties');
    if (!(await page.evaluate(() => /No properties found/.test(document.querySelector('main')?.innerText || '')))) rec.problems.push('search:empty-state-missing');

    // detail
    await page.goto(`${BASE}/properties/${P_LINKED}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await settle(page, 'Plot ');
    rec.detail = { facts: await page.evaluate(detailFactsFn), m: await page.evaluate(measureFn, { vw: w, vh: h }) };
    rec.detail.screenshot = await shot(page, `desktop-detail-${key}.png`, false);
    for (const p of problemsFor(rec.detail.m, 'detail')) rec.problems.push(p);
    for (const [k, v] of [['back', rec.detail.facts.back], ['pdf', rec.detail.facts.pdf], ['edit', rec.detail.facts.edit]]) {
      if (v && v.hit !== 'self' && v.hit !== 'not-visible') rec.problems.push(`detail:${k}-hit=${v.hit}`);
    }

    // edit dialog on unlinked fixture
    await page.goto(`${BASE}/properties/${P_UNLINKED}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await settle(page, 'Plot ');
    const editBtn = page.locator('main button', { hasText: /^Edit$/ }).first();
    await editBtn.click();
    await page.waitForTimeout(600);
    rec.editDialog = await page.evaluate(dialogFactsFn);
    rec.editDialogScreenshot = await shot(page, `desktop-dialog-edit-${key}.png`, false);
    if (!rec.editDialog.open) rec.problems.push('editDialog:did-not-open');
    else if (rec.editDialog.panel && !rec.editDialog.panel.fullyInViewport) rec.problems.push(`editDialog:panel-outside ${JSON.stringify(rec.editDialog.panel)}`);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(400);
    if (await page.evaluate(() => !!document.querySelector('.sheet-overlay[data-state="open"]'))) rec.problems.push('editDialog:escape-did-not-close');
  } catch (e) {
    rec.problems.push('error:' + String(e).slice(0, 200));
  }
  await ctx.close();
  results.base[key] = rec;
  if (rec.problems.length) results.problems.push({ viewport: key, problems: rec.problems });
}

results.generatedAt = new Date().toISOString();
writeJson('sweep-desktop-results.json', results);
console.log(JSON.stringify({ done: true, problems: results.problems }, null, 1));
await browser.close();