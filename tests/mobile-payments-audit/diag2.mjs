// Diag 2: viewport/layout widths per page — is the layout viewport being
// expanded on the detail/wizard pages (innerWidth=549 seen at a 390 emulated
// viewport)? Writes tests/mobile-payments-audit/diag2.json.
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { BASE, login, mobileCtx, settle, OUT, PAY_ACTIVE, BMR_ACTIVE } from './lib.mjs';

const COOKIE_FILE = path.join(OUT, '_cookies.json');
const browser = await chromium.launch({ headless: false });
let cookies;
if (fs.existsSync(COOKIE_FILE)) cookies = JSON.parse(fs.readFileSync(COOKIE_FILE, 'utf8'));
else { cookies = await login(browser); fs.writeFileSync(COOKIE_FILE, JSON.stringify(cookies)); }

const ROUTES = [
  ['list', '/financial/payments', 'Payments'],
  ['detail', `/financial/payments/${PAY_ACTIVE}`, null],
  ['wizard', `/financial/payments/new?bmr=${BMR_ACTIVE}`, 'Record Payment'],
];
const out = {};

for (const [w, h] of [[320, 568], [390, 844]]) {
  const key = `${w}x${h}`;
  const ctx = await mobileCtx(browser, cookies, w, h);
  const page = await ctx.newPage();
  out[key] = {};
  for (const [name, url, expect] of ROUTES) {
    await page.goto(BASE + url, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await settle(page, expect);
    await page.waitForTimeout(700);
    out[key][name] = await page.evaluate(() => {
      const de = document.documentElement;
      const meta = document.querySelector('meta[name="viewport"]');
      const vw = innerWidth;
      const widest = [...document.querySelectorAll('body *')].map((el) => {
        const r = el.getBoundingClientRect();
        return { tag: el.tagName, cls: String(el.className).slice(0, 60), right: Math.round(r.right), w: Math.round(r.width) };
      }).filter((x) => x.right > vw + 2).sort((a, b) => b.right - a.right).slice(0, 4);
      return {
        innerW: vw, innerH: innerHeight,
        deClientW: de.clientWidth, deScrollW: de.scrollWidth,
        bodyScrollW: document.body.scrollWidth,
        meta: meta ? meta.content : null,
        vv: window.visualViewport ? { w: Math.round(window.visualViewport.width), scale: window.visualViewport.scale } : null,
        dpr: devicePixelRatio,
        outerW: outerWidth,
        widest,
      };
    });
  }
  await ctx.close();
}

fs.writeFileSync(path.join(OUT, 'diag2.json'), JSON.stringify(out, null, 1));
await browser.close();
