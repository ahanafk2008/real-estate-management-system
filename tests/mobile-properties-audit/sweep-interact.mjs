// Properties INTERACTION pass — representative touch viewports (390x844 portrait,
// 568x320 landscape). Real taps on existing controls only; no form submits that
// write, no dialog confirmations, no PDF generation.
// usage: node sweep-interact.mjs
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { BASE, P_UNLINKED, login, mobileCtx, settle, shot, writeJson, readJson, OUT } from './lib.mjs';

const COOKIE_FILE = path.join(OUT, '_cookies.json');
const VIEWPORTS = [[375, 667], [390, 844], [568, 320]];

const browser = await chromium.launch({ headless: false });
let cookies;
if (fs.existsSync(COOKIE_FILE)) cookies = JSON.parse(fs.readFileSync(COOKIE_FILE, 'utf8'));
else { cookies = await login(browser); fs.writeFileSync(COOKIE_FILE, JSON.stringify(cookies)); }

const results = readJson('sweep-interact-results.json', { stage: 'interact', base: {}, problems: [], generatedAt: null });
results.problems = [];
results.base = {};

const recs = [];
for (const [w, h] of VIEWPORTS) {
  const key = `${w}x${h}`;
  const ctx = await mobileCtx(browser, cookies, w, h);
  const page = await ctx.newPage();
  const rec = { viewport: key, problems: [] };
  const fail = (m) => rec.problems.push(m);

  try {
    // ---------- 1. typed search (GET submit via Enter) ----------
    await page.goto(BASE + '/properties', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await settle(page, 'Properties');
    const search = page.locator('main search input:not([type="hidden"]), main [role="search"] input:not([type="hidden"])').first();
    await search.fill('DEMO-112');
    await search.press('Enter');
    await page.waitForTimeout(1500);
    rec.searchUrl = page.url();
    if (!/q=DEMO-112/.test(rec.searchUrl)) fail(`search:not-submitted:${rec.searchUrl}`);
    const cards = await page.locator('main a[href^="/properties/"]:not([href="/properties/new"])').count();
    rec.searchCards = cards;
    if (cards !== 1) fail(`search:cards=${cards}`);
    rec.searchShot = await shot(page, `int-search-${key}.png`, false);

    // ---------- 2. status chip tap (GET nav) ----------
    const booked = page.locator('main a', { hasText: /^Booked$/ }).first();
    await booked.click();
    await page.waitForTimeout(1200);
    rec.chipUrl = page.url();
    if (!/status=BOOKED/.test(rec.chipUrl)) fail(`chip:navigated=${rec.chipUrl}`);
    const pills = await page.evaluate(() => [...document.querySelectorAll('main span, main div')].filter((el) => el.children.length <= 2 && /^(Available|Booked|Sold)$/.test(el.textContent.trim())).map((el) => el.textContent.trim()));
    rec.chipPills = { count: pills.length, nonBooked: pills.filter((p) => p !== 'Booked').length };
    if (rec.chipPills.nonBooked > 0) fail(`chip:non-booked-pills=${rec.chipPills.nonBooked}`);
    rec.chipShot = await shot(page, `int-chip-${key}.png`, false);

    // ---------- 3. view toggle Grid <-> List ----------
    await page.goto(BASE + '/properties', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await settle(page, 'Properties');
    const listLink = page.locator('main a', { hasText: /^List$/ }).first();
    await listLink.click();
    await page.waitForTimeout(1000);
    rec.toggleUrl = page.url();
    if (!/view=list/.test(rec.toggleUrl)) fail(`toggle:not-list:${rec.toggleUrl}`);
    const listRows = await page.evaluate(() => document.querySelectorAll('main table tbody tr').length || document.querySelectorAll('main a[href^="/properties/"]').length);
    rec.listRows = listRows;
    if (!listRows) fail('toggle:list-empty');
    rec.toggleShot = await shot(page, `int-toggle-${key}.png`, false);
    // ---------- 4. pagination Next / Prev taps ----------
    await page.goto(BASE + '/properties', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await settle(page, 'Properties');
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await page.waitForTimeout(300);
    const next = page.locator('main nav a', { hasText: /^Next$/ }).first();
    if (await next.count()) {
      await next.click();
      await page.waitForTimeout(1200);
      rec.page2Url = page.url();
      if (!/page=2/.test(rec.page2Url)) fail(`pagination:next->${rec.page2Url}`);
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      await page.waitForTimeout(300);
      const prev = page.locator('main nav a', { hasText: /^(Prev|Previous)$/ }).first();
      if (await prev.count()) {
        await prev.click();
        await page.waitForTimeout(1200);
        rec.backUrl = page.url();
        if (/page=2/.test(rec.backUrl)) fail('pagination:prev-still-page2');
      } else fail('pagination:prev-missing-on-page2');
    } else fail('pagination:next-missing-on-page1');
    rec.pagShot = await shot(page, `int-pagination-${key}.png`, false);

    // ---------- 5. detail: Edit outside-click close + typed input + ESC ----------
    await page.goto(`${BASE}/properties/${P_UNLINKED}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await settle(page, 'Plot ');
    const edit = page.locator('main button', { hasText: /^Edit$/ }).first();
    await edit.click();
    await page.waitForTimeout(600);
    await page.mouse.click(4, Math.floor(h / 2));
    await page.waitForTimeout(500);
    if (await page.evaluate(() => !!document.querySelector('.sheet-overlay[data-state="open"]'))) fail('editDialog:outside-click-did-not-close');
    await edit.click();
    await page.waitForTimeout(600);
    const dlgInput = page.locator('.sheet-panel input:not([type=hidden])').first();
    if (await dlgInput.count()) {
      await dlgInput.fill('999');
      rec.dialogTyped = await dlgInput.inputValue();
      if (rec.dialogTyped !== '999') fail('editDialog:input-not-typable');
    } else fail('editDialog:no-typable-input');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(400);
    if (await page.evaluate(() => !!document.querySelector('.sheet-overlay[data-state="open"]'))) fail('editDialog:escape-did-not-close');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await settle(page, 'Plot ');
    rec.dialogLeak = await page.evaluate(() => document.body.innerText.includes('999'));
    if (rec.dialogLeak) fail('editDialog:unsaved-value-visible-after-reload');

    // ---------- 6. remove dialog: review + cancel (NEVER confirm) ----------
    const remove = page.locator('main button', { hasText: /^Remove$/ }).first();
    if (await remove.count()) {
      await remove.click();
      await page.waitForTimeout(1000);
      rec.removeDlg = await page.evaluate(() => {
        const o = document.querySelector('.sheet-overlay[data-state="open"]');
        if (!o) return { open: false };
        const p = o.querySelector('.sheet-panel');
        const buttons = p ? [...p.querySelectorAll('button')].map((b) => b.textContent.trim().slice(0, 24)) : [];
        return { open: true, title: p?.querySelector('h3')?.textContent || null, buttons };
      });
      rec.removeShot = await shot(page, `int-remove-${key}.png`, false);
      if (!rec.removeDlg.open) fail('removeDialog:did-not-open');
      await page.keyboard.press('Escape');
      await page.waitForTimeout(400);
      if (await page.evaluate(() => !!document.querySelector('.sheet-overlay[data-state="open"]'))) fail('removeDialog:escape-did-not-close');
    } else fail('removeDialog:button-missing');
  } catch (e) {
    rec.problems.push('error:' + String(e).slice(0, 250));
  }
  await ctx.close();
  recs.push(rec);
  results.base[key] = rec;
  if (rec.problems.length) results.problems.push({ viewport: key, problems: rec.problems });
}

results.generatedAt = new Date().toISOString();
writeJson('sweep-interact-results.json', results);
console.log(JSON.stringify({ done: true, viewports: recs.length, problems: results.problems.length }));
await browser.close();