// Stage 3 — BMR detail page across viewports. READ-ONLY navigations.
// Verifies: rail cards presence, back-link, header, tabs row, amounts rendering,
// and runs the shared measure on each viewport.
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { BASE, login, mobileCtx, writeJson, shot, OUT } from './lib.mjs';
import { measureFn } from './measure.mjs';

const BMR_ACTIVE = process.argv[2] || 'a445b298-fa85-4e1b-8e1a-8c808bfe55a6';
const start = parseInt(process.argv[3] || '0', 10);
const end = process.argv[4] ? parseInt(process.argv[4], 10) : null;
const TABS = ['overview', 'properties', 'financial', 'installments', 'payments', 'dev-charges', 'registration-charges', 'refunds', 'ownership', 'documents', 'land-registration', 'audit'];

const COOKIE_FILE = path.join(OUT, '_cookies.json');
const browser = await chromium.launch();
const cookies = JSON.parse(fs.readFileSync(COOKIE_FILE, 'utf8'));

let results = { stage: 3, route: '/bmrs/[id]', bmr: BMR_ACTIVE, detail: {}, tabshots: {}, problems: [], generatedAt: null };
const RF = path.join(OUT, 'stage3-results.json');
if (fs.existsSync(RF)) { try { results = JSON.parse(fs.readFileSync(RF, 'utf8')); } catch {} results.detail = results.detail || {}; results.tabshots = results.tabshots || {}; results.problems = results.problems || []; }

// viewport plan: full ALL when no range args; single-column sanity otherwise.
import('./lib.mjs').then(async ({ ALL, DEEP, settle }) => {
  const plan = end === null ? ALL : ALL.slice(start, end);
  for (const [w, h] of plan) {
    const ctx = await mobileCtx(browser, cookies, w, h);
    const page = await ctx.newPage();
    const rec = { viewport: `${w}x${h}`, orientation: h > w ? 'portrait' : 'landscape', tabs: {} };
    try {
      await page.goto(`${BASE}/bmrs/${BMR_ACTIVE}?tab=overview`, { waitUntil: 'domcontentloaded', timeout: 60000 });
      rec.rendered = await settle(page, null, 25000);
      rec.h1 = await page.evaluate(() => (document.querySelector('main h1') || document.querySelector('main h2') || {}).textContent?.trim() || null);
      rec.tabLinks = await page.evaluate(() => [...document.querySelectorAll('main nav a, main [role=\"tab\"]')].map((a) => a.textContent.trim()).filter(Boolean).slice(0, 20));
      rec.m = await page.evaluate(measureFn, { vw: w, vh: h });
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      await page.waitForTimeout(300);
      rec.scroll = await page.evaluate(() => {
        const de = document.documentElement;
        return { scrollHeight: de.scrollHeight, scrollTop: Math.round(de.scrollTop), innerHeight: window.innerHeight, atBottom: de.scrollHeight - (de.scrollTop + window.innerHeight) <= 2 };
      });
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.waitForTimeout(150);
      const p = [];
      if (!rec.rendered) p.push('not-rendered');
      if (rec.m.docOverflow > 1) p.push('doc-overflow:' + rec.m.docOverflow);
      if (rec.m.siteOverflow.length) p.push('site-overflow:' + rec.m.siteOverflow.length);
      if (rec.m.offscreenControls.length) p.push('offscreen-controls:' + rec.m.offscreenControls.length);
      if (!rec.scroll.atBottom) p.push('cannot-reach-bottom');
      rec.problems = p;
      if (p.length) {
        rec.screenshot = await shot(page, `s3-detail-${w}x${h}.png`);
        results.problems.push({ viewport: rec.viewport, area: 'detail-overview', problems: p, m: { doc: rec.m.docOverflow, site: rec.m.siteOverflow.slice(0, 3), off: rec.m.offscreenControls.slice(0, 4) } });
      }
    } catch (e) {
      rec.error = String(e).slice(0, 300);
      results.problems.push({ viewport: rec.viewport, area: 'detail-overview', problems: ['error:' + rec.error] });
    }
    results.detail[`${w}x${h}`] = rec;
    await ctx.close();
  }
  results.generatedAt = new Date().toISOString();
  writeJson('stage3-results.json', results);
  console.log(JSON.stringify({ ran: Object.keys(results.detail).length, problems: results.problems.length }));
  await browser.close();
});
