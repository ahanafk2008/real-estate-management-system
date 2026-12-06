// Probe parent chain of Record Payment button.
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { BASE, login, mobileCtx, settle, OUT } from './lib.mjs';
const COOKIE_FILE = path.join(OUT, '_cookies.json');
const HEADLESS = process.env.HEADLESS !== '0';
const browser = await chromium.launch({ headless: HEADLESS });
let cookies = JSON.parse(fs.readFileSync(COOKIE_FILE, 'utf8'));
const ctx = await mobileCtx(browser, cookies, 320, 568);
const page = await ctx.newPage();
await page.goto(BASE + '/financial/installments', { waitUntil: 'domcontentloaded', timeout: 60000 });
await settle(page, 'Installments');
await page.waitForTimeout(600);
await page.locator('main ul li button').filter({ hasText: /^Details$/ }).first().click({ timeout: 10000 });
await page.waitForTimeout(1800);
const out = await page.evaluate(() => {
  const btn = [...document.querySelectorAll('[role="dialog"] button')].find((b) => /Record Payment/.test(b.textContent));
  if (!btn) return { found: false };
  const chain = [];
  let p = btn;
  let d = 0;
  while (p && d < 10) {
    const s = getComputedStyle(p);
    const r = p.getBoundingClientRect();
    chain.push({ tag: p.tagName, cls: String(p.className).slice(0, 80), rect: { t: Math.round(r.top), b: Math.round(r.bottom), h: Math.round(r.height) }, overflowY: s.overflowY, position: s.position, scrollTop: p.scrollTop, scrollH: p.scrollHeight, clientH: p.clientHeight });
    p = p.parentElement; d++;
  }
  const body = document.querySelector('[role="dialog"] .overflow-y-auto');
  const br = body.getBoundingClientRect();
  return { found: true, chain, bodyRect: { t: Math.round(br.top), b: Math.round(br.bottom) }, bodyScrollTop: body.scrollTop, bodyScrollH: body.scrollHeight, bodyClientH: body.clientHeight, btnInBody: body.contains(btn) };
});
console.log(JSON.stringify(out, null, 1));
await ctx.close();
await browser.close();
