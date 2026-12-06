// STAGE 3: BMR detail page sweep for a data-rich ACTIVE + CANCELLED BMR.
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { BASE, ALL, mobileCtx, settle, writeJson, shot, OUT } from './lib.mjs';
import { measureFn } from './measure.mjs';

const idx = Number(process.argv[2] || 0);
const size = Number(process.argv[3] || 2);
const slice = ALL.slice(idx * size, idx * size + size);
const cookies = JSON.parse(fs.readFileSync(path.join(OUT, 'auth-cookies.json'), 'utf8'));
const ACTIVE = 'a445b298-fa85-4e1b-8e1a-8c808bfe55a6';
const CANCELLED = '74419426-0435-4235-9953-c99b435adb26';
const which = process.argv[4] || 'active';
const ID = which === 'cancelled' ? CANCELLED : ACTIVE;
const TABS = ['overview', 'properties', 'financial', 'installments', 'payments', 'dev-charges', 'registration-charges', 'land-registration', 'refunds', 'ownership', 'documents', 'audit'];
const prev = fs.existsSync(path.join(OUT, `stage3-detail-${which}.json`))
  ? JSON.parse(fs.readFileSync(path.join(OUT, `stage3-detail-${which}.json`), 'utf8')) : {};
const browser = await chromium.launch();
const out = {};
for (const [w, h] of slice) {
  const key = `${w}x${h}`;
  const rec = { viewport: key, orientation: h > w ? 'portrait' : 'landscape', tabs: {} };
  const ctx = await mobileCtx(browser, cookies, w, h);
  const page = await ctx.newPage();
  try {
    for (const t of TABS) {
      await page.goto(`${BASE}/bmrs/${ID}?tab=${t}`, { waitUntil: 'domcontentloaded', timeout: 45000 });
      const rendered = await settle(page, null, 25000);
      const m = await page.evaluate(measureFn, { vw: w, vh: h });
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      await page.waitForTimeout(250);
      const bottom = await page.evaluate(() => {
        const de = document.documentElement;
        return { atBottom: de.scrollHeight - (de.scrollTop + window.innerHeight) <= 2, sh: de.scrollHeight, st: Math.round(de.scrollTop), ih: window.innerHeight };
      });
      await page.evaluate(() => window.scrollTo(0, 0));
      const probs = [];
      if (!rendered) probs.push('not-rendered');
      if (m.docOverflow > 1) probs.push('doc-overflow:' + m.docOverflow);
      if (m.siteOverflow.length) probs.push('site-overflow:' + m.siteOverflow.map((s) => s.tag + ':' + s.left + '>' + s.right).join('|').slice(0, 120));
      if (m.offscreenControls.length) probs.push('offscreen:' + m.offscreenControls.map((o) => o.label).join('|').slice(0, 120));
      if (m.clippedControls.length) probs.push('clipped-controls:' + m.clippedControls.length);
      if (!bottom.atBottom) probs.push('cannot-reach-bottom');
      rec.tabs[t] = { rendered, probs, docOverflow: m.docOverflow, site: m.siteOverflow.slice(0, 3), off: m.offscreenControls.slice(0, 3), clippedC: m.clippedControls.slice(0, 3), scrolled: m.scrolledContainers.slice(0, 3), fixed: m.fixedSticky, bottom };
      if (probs.length) { try { rec.tabs[t].screenshot = await shot(page, `s3-${which}-${t}-${key}.png`); } catch (e) { /* noop */ } }
    }
  } catch (e) { rec.error = String(e).slice(0, 200); }
  out[key] = rec;
  await ctx.close();
}
await browser.close();
Object.assign(prev, out);
writeJson(`stage3-detail-${which}.json`, prev);
console.log(JSON.stringify({ chunk: idx, which, ran: Object.keys(out), done: Object.keys(prev).length, probs: Object.entries(out).map(([k, r]) => ({ vp: k, bad: Object.entries(r.tabs || {}).filter(([, t]) => t.probs.length).map(([t, x]) => t + ':' + x.probs.join(',')) })) }));
