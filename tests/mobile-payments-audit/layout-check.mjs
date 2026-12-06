// Layout-mode check: which presentation (table vs card list) is actually
// rendered at each viewport, plus horizontal overflow. One navigation per
// viewport — read-only.
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { BASE, ALL, login, mobileCtx, settle, writeJson, readJson, OUT } from './lib.mjs';
import { payListFactsFn } from './probe.mjs';

const COOKIE_FILE = path.join(OUT, '_cookies.json');
const browser = await chromium.launch({ headless: false });
let cookies;
if (fs.existsSync(COOKIE_FILE)) cookies = JSON.parse(fs.readFileSync(COOKIE_FILE, 'utf8'));
else { cookies = await login(browser); fs.writeFileSync(COOKIE_FILE, JSON.stringify(cookies)); }

const out = readJson('layout-results.json', { stage: 'layout', rows: [], generatedAt: null });
out.rows = [];
for (const [w, h] of ALL) {
  const ctx = await mobileCtx(browser, cookies, w, h);
  const page = await ctx.newPage();
  try {
    await page.goto(BASE + '/financial/payments', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await settle(page, 'Payments');
    await page.waitForTimeout(300);
    const f = await page.evaluate(payListFactsFn);
    const extra = await page.evaluate(() => ({
      innerWidth: innerWidth,
      docScrollW: document.documentElement.scrollWidth,
      bodyScrollW: document.body.scrollWidth,
      hasHorizontalScroll: document.documentElement.scrollWidth > innerWidth + 1,
      mqLg: matchMedia('(min-width: 1024px)').matches,
      mqSm: matchMedia('(min-width: 640px)').matches,
      isMobileUA: /Mobile/i.test(navigator.userAgent),
      clientW: document.documentElement.clientWidth,
    }));
    out.rows.push({ viewport: `${w}x${h}`, h1: f.h1, cards: f.cards, layout: f.layout, extra, rowMinH: (f.layout && f.layout.list && f.layout.list.rect.h) ? Math.round(f.layout.list.rect.h / Math.max(1, f.layout.lis)) : null });
  } catch (e) {
    out.rows.push({ viewport: `${w}x${h}`, error: String(e).slice(0, 160) });
  }
  await ctx.close();
}
out.generatedAt = new Date().toISOString();
writeJson('layout-results.json', out);
for (const r of out.rows) console.log(JSON.stringify(r));
await browser.close();
