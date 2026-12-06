// Diagnostic: method-listbox geometry at short landscape heights (812x375)
// where the forms sweep saw `method:option-off-vp: Mobile Banking`.
// Captures layout/visual viewport + listbox/option rects on wizard and edit.
// Writes tests/mobile-payments-audit/diag3.json (stdout capture is unreliable).
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { BASE, login, mobileCtx, settle, OUT, PAY_EDIT, BMR_ACTIVE } from './lib.mjs';
import { payFormFactsFn } from './probe.mjs';

const COOKIE_FILE = path.join(OUT, '_cookies.json');
const browser = await chromium.launch({ headless: false });
let cookies;
if (fs.existsSync(COOKIE_FILE)) cookies = JSON.parse(fs.readFileSync(COOKIE_FILE, 'utf8'));
else { cookies = await login(browser); fs.writeFileSync(COOKIE_FILE, JSON.stringify(cookies)); }

const out = {};
const grab = async (page) => page.evaluate(() => {
  const lb = document.querySelector('[role="listbox"]');
  const vp = window.visualViewport;
  const base = {
    innerW: innerWidth, innerH: innerHeight,
    deClientW: document.documentElement.clientWidth, deScrollW: document.documentElement.scrollWidth,
    deClientH: document.documentElement.clientHeight, deScrollH: document.documentElement.scrollHeight,
    vv: vp ? { w: Math.round(vp.width), h: Math.round(vp.height), scale: vp.scale, offsetTop: Math.round(vp.offsetTop) } : null,
    scrollY: Math.round(window.scrollY),
  };
  if (!lb) return { ...base, listbox: null };
  const r = lb.getBoundingClientRect();
  const s = getComputedStyle(lb);
  const opts = [...lb.querySelectorAll('[role="option"]')].map((o) => {
    const or = o.getBoundingClientRect();
    return { text: (o.textContent || '').trim().slice(0, 20), t: Math.round(or.top), b: Math.round(or.bottom), inLb: or.bottom <= r.bottom + 1 };
  });
  const trig = document.querySelector('main button[aria-label="Method"]');
  const tr = trig ? trig.getBoundingClientRect() : null;
  return {
    ...base,
    listbox: { rect: { t: Math.round(r.top), b: Math.round(r.bottom), l: Math.round(r.left), r: Math.round(r.right) }, position: s.position, top: s.top, bottom: s.bottom, maxHeight: s.maxHeight, overflowY: s.overflowY, scrollH: lb.scrollHeight, clientH: lb.clientHeight },
    trigger: tr ? { t: Math.round(tr.top), b: Math.round(tr.bottom) } : null,
    options: opts,
    optionsBeyondInnerH: opts.filter((o) => o.b > innerHeight + 1).map((o) => o.text),
  };
});

{
  const ctx = await mobileCtx(browser, cookies, 812, 375);
  const page = await ctx.newPage();
  await page.goto(BASE + `/financial/payments/new?bmr=${BMR_ACTIVE}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await settle(page, 'Record Payment');
  await page.waitForTimeout(500);
  const setter = await page.evaluate(() => {
    const lab = [...document.querySelectorAll('main label')].find((l) => /Amount/.test(l.textContent || ''));
    const id = lab ? lab.getAttribute('for') : null;
    const input = id ? document.getElementById(id) : (lab ? lab.parentElement.querySelector('input') : null);
    if (!input) return 'no-input';
    const set = Object.getOwnPropertyDescriptor(input.constructor.prototype, 'value').set;
    set.call(input, '5000');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return 'ok';
  });
  await page.waitForTimeout(300);
  await page.locator('main button[aria-label="Method"]').first().click({ timeout: 8000 });
  await page.waitForTimeout(400);
  out.wizard812x375 = await grab(page);
  out.wizard812x375.amountFill = setter;
  await page.keyboard.press('Escape');
  await ctx.close();
}
{
  const ctx = await mobileCtx(browser, cookies, 844, 390);
  const page = await ctx.newPage();
  await page.goto(BASE + `/financial/payments/${PAY_EDIT}/edit`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await settle(page, 'Edit Payment');
  await page.waitForTimeout(500);
  await page.locator('main button[aria-label="Method"]').first().click({ timeout: 8000 });
  await page.waitForTimeout(400);
  out.edit844x390 = await grab(page);
  await page.keyboard.press('Escape');
  await ctx.close();
}

fs.writeFileSync(path.join(OUT, 'diag3.json'), JSON.stringify(out, null, 1));
await browser.close();
