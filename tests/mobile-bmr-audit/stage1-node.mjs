// STAGE 1 — /bmrs list page: base layout on all 28 viewports, search / filter
// chips / pagination on the 10 representative viewports.  READ-ONLY.
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { BASE, ALL, DEEP, PORTRAIT, LANDSCAPE, OUT, login, mobileCtx, settle, writeJson, shot } from './lib.mjs';
import { measureFn } from './measure.mjs';

const args = process.argv.slice(2);
const onlyList = args.length ? args : null; // one or more "WxH" filters; empty = all
function wanted(key) { return !onlyList || onlyList.includes(key); }

const browser = await chromium.launch();
const cookies = await login(browser);

const results = { stage: 1, route: '/bmrs', base: {}, deep: {}, problems: [], generatedAt: new Date().toISOString() };

async function openList(ctx) {
  const page = await ctx.newPage();
  await page.goto(BASE + '/bmrs', { waitUntil: 'domcontentloaded', timeout: 60000 });
  const rendered = await settle(page, 'BMR Accounts');
  return { page, rendered };
}

// ------------------------------------------------ base page (28 viewports)
for (const [w, h] of ALL) {
  if (!wanted(`${w}x${h}`)) continue;
  const ctx = await mobileCtx(browser, cookies, w, h);
  const rec = { viewport: `${w}x${h}`, orientation: h > w ? 'portrait' : 'landscape' };
  const page = await ctx.newPage();
  try {
    await page.goto(BASE + '/bmrs', { waitUntil: 'domcontentloaded', timeout: 60000 });
    rec.rendered = await settle(page, 'BMR Accounts');
    rec.h1 = await page.evaluate(() => (document.querySelector('main h1') || {}).textContent || null);
    rec.mobileCards = await page.evaluate(() => document.querySelectorAll('main ul > li').length);
    rec.tableVisible = await page.evaluate(() => {
      const t = document.querySelector('main table');
      return t && t.closest('div') ? getComputedStyle(t.closest('div')).display !== 'none' : false;
    });
    rec.m = await page.evaluate(measureFn, { vw: w, vh: h });
    // top -> bottom -> top scroll and reachability of the last row action
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await page.waitForTimeout(350);
    rec.scroll = await page.evaluate(() => {
      const de = document.documentElement;
      const opens = [...document.querySelectorAll('main ul li a')].filter((a) => a.textContent.trim().startsWith('Open'));
      const last = opens[opens.length - 1] || null;
      let hit = null, rect = null;
      if (last) {
        const r = last.getBoundingClientRect();
        rect = { top: Math.round(r.top), bottom: Math.round(r.bottom), h: Math.round(r.height) };
        const cx = Math.min(Math.max(r.left + r.width / 2, 1), window.innerWidth - 1);
        const cy = Math.min(Math.max(r.top + r.height / 2, 1), window.innerHeight - 1);
        const top = document.elementFromPoint(cx, cy);
        hit = top ? (top === last || last.contains(top) || top.contains(last) ? 'self' : top.tagName + '.' + String(top.className).slice(0, 40)) : 'none';
      }
      return {
        scrollHeight: de.scrollHeight, scrollTop: Math.round(de.scrollTop), innerHeight: window.innerHeight,
        atBottom: de.scrollHeight - (de.scrollTop + window.innerHeight) <= 2,
        lastOpenHit: hit, lastOpenRect: rect
      };
    });
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(220);
    const p = [];
    if (!rec.rendered) p.push('not-rendered');
    if (rec.m.docOverflow > 1) p.push('doc-overflow:' + rec.m.docOverflow);
    if (rec.m.siteOverflow.length) p.push('site-overflow:' + rec.m.siteOverflow.length);
    if (rec.m.offscreenControls.length) p.push('offscreen-controls:' + rec.m.offscreenControls.length);
    if (rec.m.clippedText.length) p.push('clipped-text:' + rec.m.clippedText.length);
    if (rec.m.clippedControls.length) p.push('clipped-controls:' + rec.m.clippedControls.length);
    if (rec.m.h1UnderHeader) p.push('h1-under-header');
    if (!rec.scroll.atBottom) p.push('cannot-reach-bottom');
    if (rec.scroll.lastOpenHit && rec.scroll.lastOpenHit !== 'self') p.push('last-action-covered-by:' + rec.scroll.lastOpenHit);
    rec.problems = p;
    if (p.length) {
      rec.screenshot = await shot(page, `s1-base-${w}x${h}.png`);
      results.problems.push({ viewport: rec.viewport, area: 'list-base', problems: p, m: rec.m, scroll: rec.scroll });
    }
  } catch (e) {
    rec.error = String(e).slice(0, 300);
    results.problems.push({ viewport: rec.viewport, area: 'list-base', problems: ['error:' + rec.error] });
  }
  results.base[`${w}x${h}`] = rec;
  await ctx.close();
}
// __APPEND__
try {
  const prev = JSON.parse(fs.readFileSync(path.join(OUT, 'stage1-results.json'), 'utf8'));
  for (const [k, v] of Object.entries(prev.base || {})) if (!results.base[k]) results.base[k] = v;
  for (const [k, v] of Object.entries(prev.deep || {})) if (!results.deep[k]) results.deep[k] = v;
  const seen = new Set(results.problems.map((p) => p.viewport + '|' + p.area));
  for (const p of prev.problems || []) if (!seen.has(p.viewport + '|' + p.area)) results.problems.push(p);
} catch { /* first run */ }
writeJson('stage1-results.json', results);
console.log(JSON.stringify({
  stage: 1, ran: Object.keys(results.base).length,
  portrait: PORTRAIT.length, landscape: LANDSCAPE.length,
  baseProblems: results.problems.filter((p) => p.area === 'list-base').length,
  deepRan: Object.keys(results.deep).length,
  deepProblems: results.problems.filter((p) => p.area !== 'list-base').length
}));
await browser.close();
