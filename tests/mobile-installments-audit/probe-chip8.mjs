// 480x854 elementFromPoint + eval click.
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { BASE, login, mobileCtx, settle, OUT } from './lib.mjs';
const COOKIE_FILE = path.join(OUT, '_cookies.json');
const HEADLESS = process.env.HEADLESS !== '0';
const browser = await chromium.launch({ headless: HEADLESS });
let cookies = JSON.parse(fs.readFileSync(COOKIE_FILE, 'utf8'));
const ctx = await mobileCtx(browser, cookies, 480, 854);
const page = await ctx.newPage();
await page.goto(BASE + '/financial/installments', { waitUntil: 'domcontentloaded', timeout: 60000 });
await settle(page, 'Installments');
await page.waitForTimeout(800);
const info = await page.evaluate(() => {
  const a = [...document.querySelectorAll('main a')].find((x) => x.textContent.trim() === 'Unpaid' && (x.getAttribute('href') || '').includes('paymentState'));
  const r = a.getBoundingClientRect();
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  const el = document.elementFromPoint(cx, cy);
  const chain = [];
  let p = el; let d = 0;
  while (p && d < 5) { chain.push(`${p.tagName}:${(p.textContent || '').trim().slice(0, 20)}`); p = p.parentElement; d++; }
  return { rect: { l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom) }, center: { x: Math.round(cx), y: Math.round(cy) }, top: el ? el.tagName + ':' + (el.textContent || '').trim().slice(0, 30) : null, chain, vh: innerHeight, vw: innerWidth, scrollY: window.scrollY };
});
console.log(JSON.stringify(info, null, 1));
await page.evaluate(() => { const a = [...document.querySelectorAll('main a')].find((x) => x.textContent.trim() === 'Unpaid' && (x.getAttribute('href') || '').includes('paymentState')); a.click(); });
await page.waitForTimeout(2000);
console.log('after eval ' + page.url());
await ctx.close();
await browser.close();
