// Probe Unpaid chip click target.
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { BASE, login, mobileCtx, settle, OUT } from './lib.mjs';
const COOKIE_FILE = path.join(OUT, '_cookies.json');
const HEADLESS = process.env.HEADLESS !== '0';
const browser = await chromium.launch({ headless: HEADLESS });
let cookies = JSON.parse(fs.readFileSync(COOKIE_FILE, 'utf8'));
const ctx = await mobileCtx(browser, cookies, 390, 844);
const page = await ctx.newPage();
await page.goto(BASE + '/financial/installments', { waitUntil: 'domcontentloaded', timeout: 60000 });
await settle(page, 'Installments');
await page.waitForTimeout(600);
const info = await page.evaluate(() => {
  const R = (el) => { const r = el.getBoundingClientRect(); return { l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom) }; };
  const chips = [...document.querySelectorAll('main a')].filter((a) => /^(All|Active|Cancelled|Paid|Unpaid)$/.test(a.textContent.trim())).map((a) => ({ label: a.textContent.trim(), href: a.getAttribute('href'), rect: R(a), visible: (() => { const s = getComputedStyle(a); const r = a.getBoundingClientRect(); return s.display !== 'none' && r.width > 1; })() }));
  const unpaid = [...document.querySelectorAll('main a')].find((a) => a.textContent.trim() === 'Unpaid');
  const ur = unpaid.getBoundingClientRect();
  const cx = ur.left + ur.width / 2, cy = ur.top + ur.height / 2;
  const at = document.elementFromPoint(cx, cy);
  return { chips, unpaidCenter: { x: Math.round(cx), y: Math.round(cy) }, elementAt: at ? `${at.tagName}:${(at.textContent || '').trim().slice(0, 20)}:${at.getAttribute('href') || at.className}` : null };
});
console.log(JSON.stringify(info, null, 1));
// Try dispatching click via Playwright on the specific Unpaid href
const unpaidByHref = page.locator('main a[href*="paymentState=UNPAID"]').first();
console.log('HREF_COUNT ' + await page.locator('main a[href*="paymentState=UNPAID"]').count());
console.log('HREF_VISIBLE ' + await unpaidByHref.isVisible().catch(() => 'err'));
await unpaidByHref.scrollIntoViewIfNeeded().catch(() => {});
await unpaidByHref.click({ timeout: 8000 });
await page.waitForTimeout(1500);
console.log('AFTER HREF CLICK ' + page.url());
await ctx.close();
await browser.close();
