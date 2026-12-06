// Stage 2 — search / filter / pagination on the 10 DEEP viewports. READ-ONLY.
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { BASE, DEEP, login, mobileCtx, settle, writeJson, shot, OUT } from './lib.mjs';
import { measureFn } from './measure.mjs';

const start = parseInt(process.argv[2] || '0', 10);
const end = parseInt(process.argv[3] || String(DEEP.length), 10);
const COOKIE_FILE = path.join(OUT, '_cookies.json');

const browser = await chromium.launch();
const cookies = JSON.parse(fs.readFileSync(COOKIE_FILE, 'utf8'));

let results = { stage: 2, route: '/bmrs', deep: {}, problems: [], generatedAt: null };
const RF = path.join(OUT, 'stage2-results.json');
if (fs.existsSync(RF)) { try { results = JSON.parse(fs.readFileSync(RF, 'utf8')); } catch {} results.deep = results.deep || {}; results.problems = results.problems || []; }

for (let i = start; i < Math.min(end, DEEP.length); i++) {
  const [w, h] = DEEP[i];
  const ctx = await mobileCtx(browser, cookies, w, h);
  const page = await ctx.newPage();
  const rec = { viewport: `${w}x${h}`, orientation: h > w ? 'portrait' : 'landscape' };
  try {
    await page.goto(BASE + '/bmrs', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await settle(page, 'BMR Accounts', 25000);
    // Search: type into the list search input, submit via Enter
    const box = page.locator('main form[role="search"] input[name="q"]');
    rec.searchBox = { count: await box.count() };
    await box.tap();
    await box.fill('Mizanur');
    await page.waitForTimeout(150);
    await box.press('Enter');
    await settle(page, 'BMR Accounts', 25000);
    rec.search = {
      url: page.url(),
      rows: await page.evaluate(() => document.querySelectorAll('main ul > li').length),
      empty: await page.evaluate(() => /No BMR accounts found/i.test(document.body.innerText)),
    };
    rec.search.m = await page.evaluate(measureFn, { vw: w, vh: h });
    if (rec.search.m.docOverflow > 1 || rec.search.m.offscreenControls.length) {
      rec.search.screenshot = await shot(page, `s2-search-${w}x${h}.png`);
      results.problems.push({ viewport: rec.viewport, area: 'list-search', problems: ['layout'], m: { doc: rec.search.m.docOverflow, off: rec.search.m.offscreenControls.slice(0, 4) } });
    } else rec.search.problems = [];
    // Filter chip: tap a status chip, verify navigation + rows
    await page.goto(BASE + '/bmrs', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await settle(page, 'BMR Accounts', 25000);
    const chip = page.locator('main a', { hasText: /^Cancelled$/ }).first();
    rec.filter = { chipCount: await chip.count(), chipBox: await chip.boundingBox().then((b) => b && { w: Math.round(b.width), h: Math.round(b.height), x: Math.round(b.x), y: Math.round(b.y) }).catch(() => null) };
    await chip.tap();
    await settle(page, 'BMR Accounts', 25000);
    rec.filter.url = page.url();
    rec.filter.rows = await page.evaluate(() => document.querySelectorAll('main ul > li').length);
    rec.filter.m = await page.evaluate(measureFn, { vw: w, vh: h });
    if (rec.filter.m.docOverflow > 1 || rec.filter.m.offscreenControls.length) {
      rec.filter.screenshot = await shot(page, `s2-filter-${w}x${h}.png`);
      results.problems.push({ viewport: rec.viewport, area: 'list-filter', problems: ['layout'], m: { doc: rec.filter.m.docOverflow, off: rec.filter.m.offscreenControls.slice(0, 4) } });
    } else rec.filter.problems = [];
    // Pagination: tap Next from page 1
    await page.goto(BASE + '/bmrs', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await settle(page, 'BMR Accounts', 25000);
    const next = page.locator('main nav a', { hasText: /^Next$/ });
    rec.pagination = { nextCount: await next.count() };
    if (rec.pagination.nextCount > 0) {
      rec.pagination.nextBox = await next.first().boundingBox().then((b) => b && { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height) }).catch(() => null);
      await next.first().tap();
      await settle(page, 'BMR Accounts', 25000);
      rec.pagination.url = page.url();
      rec.pagination.rows = await page.evaluate(() => document.querySelectorAll('main ul > li').length);
      rec.pagination.m = await page.evaluate(measureFn, { vw: w, vh: h });
      if (rec.pagination.m.docOverflow > 1 || rec.pagination.m.offscreenControls.length) {
        rec.pagination.screenshot = await shot(page, `s2-page2-${w}x${h}.png`);
        results.problems.push({ viewport: rec.viewport, area: 'list-pagination', problems: ['layout'], m: { doc: rec.pagination.m.docOverflow } });
      } else rec.pagination.problems = [];
    } else {
      results.problems.push({ viewport: rec.viewport, area: 'list-pagination', problems: ['next-not-found'] });
    }
  } catch (e) {
    rec.error = String(e).slice(0, 300);
    results.problems.push({ viewport: rec.viewport, area: 'list-deep', problems: ['error:' + rec.error] });
  }
  results.deep[`${w}x${h}`] = rec;
  await ctx.close();
}
results.generatedAt = new Date().toISOString();
writeJson('stage2-results.json', results);
console.log(JSON.stringify({ chunk: [start, end], ran: Object.keys(results.deep).length, problems: results.problems.length }));
await browser.close();
