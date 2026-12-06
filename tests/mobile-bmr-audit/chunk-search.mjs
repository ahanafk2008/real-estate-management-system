// STAGE 2: action inventory + search/filter chips/pagination on DEEP (10) viewports.
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { BASE, DEEP, mobileCtx, settle, writeJson, shot, OUT } from './lib.mjs';
import { measureFn } from './measure.mjs';

const idx = Number(process.argv[2] || 0);
const size = Number(process.argv[3] || 2);
const slice = DEEP.slice(idx * size, idx * size + size);
const cookies = JSON.parse(fs.readFileSync(path.join(OUT, 'auth-cookies.json'), 'utf8'));
const prev = fs.existsSync(path.join(OUT, 'stage2-search.json'))
  ? JSON.parse(fs.readFileSync(path.join(OUT, 'stage2-search.json'), 'utf8')) : {};
const browser = await chromium.launch();
const out = {};
for (const [w, h] of slice) {
  const key = `${w}x${h}`;
  const rec = { viewport: key, orientation: h > w ? 'portrait' : 'landscape' };
  const ctx = await mobileCtx(browser, cookies, w, h);
  const page = await ctx.newPage();
  try {
    await page.goto(BASE + '/bmrs', { waitUntil: 'domcontentloaded', timeout: 45000 });
    await settle(page, 'BMR Accounts', 25000);
    // action inventory: once at 390x844 only, but record per-viewport controls count
    rec.actions = await page.evaluate(() => {
      const btns = [...document.querySelectorAll('main a, main button')].map((a) => (a.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 30));
      return { newBMR: !!document.querySelector('main a[href=\"/bmrs/new\"]'), search: !!document.querySelector('main form[role=\"search\"] input[name=\"q\"]'), chips: [...document.querySelectorAll('main a')].map((a) => a.textContent.trim()).filter((t) => ['All', 'Active', 'Cancelled'].includes(t)), pagination: !!document.querySelector('main nav'), openLinks: document.querySelectorAll('main ul li a').length };
    });
    // search
    const box = page.locator('main form[role=\"search\"] input[name=\"q\"]');
    await box.tap();
    await box.fill('Mizanur');
    await box.press('Enter');
    await settle(page, 'BMR Accounts', 25000);
    rec.search = {
      url: page.url(),
      rows: await page.evaluate(() => document.querySelectorAll('main ul > li').length),
      empty: await page.evaluate(() => /No BMR accounts found/i.test(document.body.innerText)),
      m: await page.evaluate(measureFn, { vw: w, vh: h })
    };
    // filter chip Cancelled
    await page.goto(BASE + '/bmrs', { waitUntil: 'domcontentloaded', timeout: 45000 });
    await settle(page, 'BMR Accounts', 25000);
    const chip = page.locator('main a', { hasText: /^Cancelled$/ }).first();
    const chipBox = await chip.boundingBox();
    rec.chipBox = chipBox ? { w: Math.round(chipBox.width), h: Math.round(chipBox.height), x: Math.round(chipBox.x) } : null;
    await chip.tap();
    try { await page.waitForURL(/status=CANCELLED/, { timeout: 15000 }); } catch (e) { /* record */ }
    await settle(page, 'BMR Accounts', 25000);
    rec.filter = { url: page.url(), rows: await page.evaluate(() => document.querySelectorAll('main ul > li').length), m: await page.evaluate(measureFn, { vw: w, vh: h }) };
    // pagination
    await page.goto(BASE + '/bmrs', { waitUntil: 'domcontentloaded', timeout: 45000 });
    await settle(page, 'BMR Accounts', 25000);
    const next = page.locator('main nav a', { hasText: /^Next$/ });
    rec.hasNext = await next.count();
    if (rec.hasNext > 0) {
      const nb = await next.first().boundingBox();
      rec.nextBox = nb ? { x: Math.round(nb.x), y: Math.round(nb.y), w: Math.round(nb.width), h: Math.round(nb.height) } : null;
      await next.first().tap();
      await settle(page, 'BMR Accounts', 25000);
      rec.page2 = { url: page.url(), rows: await page.evaluate(() => document.querySelectorAll('main ul > li').length), m: await page.evaluate(measureFn, { vw: w, vh: h }) };
    }
    const probs = [];
    for (const [nm, m] of [['search', rec.search.m], ['filter', rec.filter.m], ...(rec.page2 ? [['page2', rec.page2.m]] : [])]) {
      if (m.docOverflow > 1) probs.push(nm + '-doc-overflow:' + m.docOverflow);
      if (m.offscreenControls.length) probs.push(nm + '-offscreen:' + m.offscreenControls.map((o) => o.label).join('|').slice(0, 80));
      if (m.clippedControls.length) probs.push(nm + '-clipped-controls:' + m.clippedControls.length);
    }
    rec.problems = probs;
    if (probs.length) { try { rec.screenshot = await shot(page, `s2-${key}.png`); } catch (e) { /* noop */ } }
  } catch (e) { rec.error = String(e).slice(0, 200); rec.problems = ['error:' + rec.error]; }
  out[key] = rec;
  await ctx.close();
}
await browser.close();
Object.assign(prev, out);
writeJson('stage2-search.json', prev);
console.log(JSON.stringify({ chunk: idx, ran: Object.keys(out), done: Object.keys(prev).length, probs: Object.values(out).map((r) => ({ vp: r.viewport, problems: r.problems, search: [r.search?.rows, r.search?.url?.slice(-40)], filter: [r.filter?.rows, r.filter?.url?.slice(-40)], page2: r.page2 ? [r.page2.rows, r.page2.url.slice(-30)] : null, hasNext: r.hasNext })) }));
