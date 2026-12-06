// Repro 844x390 unpaid + layout.
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { BASE, login, mobileCtx, settle, shot, OUT } from './lib.mjs';
const COOKIE_FILE = path.join(OUT, '_cookies.json');
const HEADLESS = process.env.HEADLESS !== '0';
const browser = await chromium.launch({ headless: HEADLESS });
let cookies = JSON.parse(fs.readFileSync(COOKIE_FILE, 'utf8'));
const ctx = await mobileCtx(browser, cookies, 844, 390);
const page = await ctx.newPage();
await page.goto(BASE + '/financial/installments', { waitUntil: 'domcontentloaded', timeout: 60000 });
await settle(page, 'Installments');
await page.waitForTimeout(800);
const info = await page.evaluate(() => {
  const as = [...document.querySelectorAll('main a')].filter((a) => /^(All|Active|Cancelled|Paid|Unpaid)$/.test(a.textContent.trim())).map((a) => {
    const r = a.getBoundingClientRect();
    return { label: a.textContent.trim(), href: a.getAttribute('href'), rect: { l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom) } };
  });
  const u = [...document.querySelectorAll('main a')].find((x) => x.textContent.trim() === 'Unpaid' && (x.getAttribute('href') || '').includes('paymentState'));
  const r = u.getBoundingClientRect();
  const el = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  return { chips: as, centerTop: el ? el.tagName + ':' + (el.textContent || '').trim().slice(0, 20) : null };
});
console.log(JSON.stringify(info, null, 1));
await shot(page, 'probe-landscape-844x390.png', false);
const u = page.locator('main a[href*="paymentState=UNPAID"]').first();
await u.scrollIntoViewIfNeeded();
await u.click({ timeout: 10000 });
await settle(page, 'Installments');
await page.waitForTimeout(1500);
console.log('after click ' + page.url());
await ctx.close();
await browser.close();
