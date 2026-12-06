// One-off read-only probe: capture list bottom-of-page state at a viewport.
// usage: node probe-bottom.mjs <w> <h>
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { BASE, login, mobileCtx, settle, shot, OUT } from './lib.mjs';

const w = parseInt(process.argv[2] || '812', 10);
const h = parseInt(process.argv[3] || '375', 10);
const COOKIE_FILE = path.join(OUT, '_cookies.json');

const browser = await chromium.launch({ headless: false });
let cookies;
if (fs.existsSync(COOKIE_FILE)) cookies = JSON.parse(fs.readFileSync(COOKIE_FILE, 'utf8'));
else { cookies = await login(browser); fs.writeFileSync(COOKIE_FILE, JSON.stringify(cookies)); }

const ctx = await mobileCtx(browser, cookies, w, h);
const page = await ctx.newPage();
await page.goto(`${BASE}/properties`, { waitUntil: 'domcontentloaded', timeout: 60000 });
await settle(page, 'plots');
await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
await page.waitForTimeout(600);
const facts = await page.evaluate(() => {
  const vw = innerWidth, vh = innerHeight;
  const links = [...document.querySelectorAll('main a[href^="/properties/"]:not([href="/properties/new"])')];
  const last = links[links.length - 1] || null;
  const r = last ? last.getBoundingClientRect() : null;
  const cx = r ? r.left + r.width / 2 : 0, cy = r ? r.top + r.height / 2 : 0;
  const top = r && cx >= 0 && cx <= vw && cy >= 0 && cy <= vh ? document.elementFromPoint(cx, cy) : null;
  return {
    vw, vh, cards: links.length,
    lastRect: r ? { l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom) } : null,
    center: { cx: Math.round(cx), cy: Math.round(cy) },
    centerInViewport: !!(cx >= 0 && cx <= vw && cy >= 0 && cy <= vh),
    topEl: top ? `${top.tagName}.${String(top.className).slice(0, 40)}` : null,
    lastContainsTop: top && last ? (last === top || last.contains(top) || top.contains(last)) : null,
    atBottom: document.documentElement.scrollHeight - Math.round(document.documentElement.scrollTop) - vh <= 2,
    // what part of the last card is NOT covered: sample points across it
    points: r ? [0.15, 0.5, 0.85].map((f) => {
      const y = Math.round(r.top + r.height * f);
      const t = y >= 0 && y <= vh ? document.elementFromPoint(Math.min(Math.max(cx, 1), vw - 1), y) : null;
      return { f, y, el: t ? `${t.tagName}.${String(t.className).slice(0, 30)}` : null, coveredByLast: t && last ? (last === t || last.contains(t) || t.contains(last)) : null };
    }) : null,
  };
});
const shotPath = await shot(page, `bottom-${w}x${h}.png`, false);
console.log(JSON.stringify({ facts, shotPath }, null, 1));
await ctx.close();
await browser.close();
