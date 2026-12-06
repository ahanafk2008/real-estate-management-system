// Scope-correct probe: count dialogs, find installment dialog body, scroll it.
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { BASE, login, mobileCtx, settle, shot, OUT } from './lib.mjs';
const COOKIE_FILE = path.join(OUT, '_cookies.json');
const HEADLESS = process.env.HEADLESS !== '0';
const browser = await chromium.launch({ headless: HEADLESS });
let cookies = JSON.parse(fs.readFileSync(COOKIE_FILE, 'utf8'));
const ctx = await mobileCtx(browser, cookies, 320, 568);
const page = await ctx.newPage();
await page.goto(BASE + '/financial/installments', { waitUntil: 'domcontentloaded', timeout: 60000 });
await settle(page, 'Installments');
await page.waitForTimeout(600);
const baseCount = await page.evaluate(() => document.querySelectorAll('[role="dialog"]').length);
console.log('BASE_DIALOGS ' + baseCount);
await page.locator('main ul li button').filter({ hasText: /^Details$/ }).first().click({ timeout: 10000 });
await page.waitForTimeout(1800);
const out = await page.evaluate(() => {
  const all = [...document.querySelectorAll('[role="dialog"]')].map((d, idx) => {
    const h3 = d.querySelector('h3');
    const r = d.getBoundingClientRect();
    return { idx, title: (h3 ? h3.textContent : '').replace(/\s+/g, ' ').trim().slice(0, 50), state: d.getAttribute('data-state'), inert: d.hasAttribute('inert'), rect: { t: Math.round(r.top), b: Math.round(r.bottom) } };
  });
  const inst = [...document.querySelectorAll('[role="dialog"]')].find((d) => /Installment Details/.test((d.querySelector('h3') || {}).textContent || ''));
  const body = inst ? inst.querySelector('.overflow-y-auto') : null;
  const btn = inst ? [...inst.querySelectorAll('button')].find((b) => /Record Payment/.test(b.textContent)) : null;
  const R = (el) => { const r = el.getBoundingClientRect(); return { t: Math.round(r.top), b: Math.round(r.bottom) }; };
  return {
    all,
    bodyFound: !!body,
    bodyRect: body ? R(body) : null,
    bodyScrollH: body ? body.scrollHeight : null,
    bodyClientH: body ? body.clientHeight : null,
    btnInScopedBody: body && btn ? body.contains(btn) : null,
    btnRect: btn ? R(btn) : null,
    docScrollY: window.scrollY,
  };
});
console.log(JSON.stringify(out, null, 1));
// Scroll the SCOPED body to bottom
await page.evaluate(() => {
  const inst = [...document.querySelectorAll('[role="dialog"]')].find((d) => /Installment Details/.test((d.querySelector('h3') || {}).textContent || ''));
  const body = inst.querySelector('.overflow-y-auto');
  body.scrollTop = body.scrollHeight;
});
await page.waitForTimeout(400);
const after = await page.evaluate(() => {
  const inst = [...document.querySelectorAll('[role="dialog"]')].find((d) => /Installment Details/.test((d.querySelector('h3') || {}).textContent || ''));
  const body = inst.querySelector('.overflow-y-auto');
  const btn = [...inst.querySelectorAll('button')].find((b) => /Record Payment/.test(b.textContent));
  const R = (el) => { const r = el.getBoundingClientRect(); return { t: Math.round(r.top), b: Math.round(r.bottom), vh: innerHeight, inView: r.top >= -1 && r.bottom <= innerHeight + 1 }; };
  return { scrollTop: body.scrollTop, scrollH: body.scrollHeight, clientH: body.clientHeight, btn: btn ? R(btn) : null };
});
console.log('AFTER_SCOPED_SCROLL ' + JSON.stringify(after));
await shot(page, 'probe-scoped-bottom-320x568.png', false);
await ctx.close();
await browser.close();
