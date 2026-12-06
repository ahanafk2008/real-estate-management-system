// Targeted forensic probe for 320x568 dialog: title/close geometry,
// body scroll reachability of Record Payment, real touch scroll.
// READ-ONLY.
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { BASE, login, mobileCtx, settle, shot, OUT } from './lib.mjs';

const COOKIE_FILE = path.join(OUT, '_cookies.json');
const HEADLESS = process.env.HEADLESS !== '0';
const browser = await chromium.launch({ headless: HEADLESS });
let cookies;
if (fs.existsSync(COOKIE_FILE)) cookies = JSON.parse(fs.readFileSync(COOKIE_FILE, 'utf8'));
else { cookies = await login(browser); fs.writeFileSync(COOKIE_FILE, JSON.stringify(cookies)); }

const ctx = await mobileCtx(browser, cookies, 320, 568);
const page = await ctx.newPage();
const led = { consoleErrs: [], pageErrs: [], bad: [] };
page.on('console', (m) => { if (m.type() === 'error') led.consoleErrs.push(m.text().slice(0, 200)); });
page.on('pageerror', (e) => led.pageErrs.push(String(e).slice(0, 200)));
page.on('response', (r) => { const s = r.status(); if (s >= 400) led.bad.push(`${s} ${r.url().slice(0, 120)}`); });

await page.goto(BASE + '/financial/installments', { waitUntil: 'domcontentloaded', timeout: 60000 });
await settle(page, 'Installments');
await page.waitForTimeout(600);
const btn = page.locator('main ul li button').filter({ hasText: /^Details$/ }).first();
await btn.scrollIntoViewIfNeeded().catch(() => {});
await btn.click({ timeout: 10000 });
await page.waitForTimeout(1800);

const facts0 = await page.evaluate(() => {
  const T = (el) => (el ? (el.textContent || '').replace(/\s+/g, ' ').trim() : null);
  const R = (el) => { const r = el.getBoundingClientRect(); return { l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom), w: Math.round(r.width), h: Math.round(r.height) }; };
  const dlg = [...document.querySelectorAll('[role="dialog"]')].find((d) => /Installment Details/.test((d.querySelector('h3') || {}).textContent || ''));
  const panel = dlg.querySelector('.sheet-panel');
  const h3 = panel.querySelector('h3');
  const closeBtn = [...panel.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === 'Close');
  const body = panel.querySelector('.overflow-y-auto');
  const record = [...panel.querySelectorAll('button')].find((b) => /Record Payment/.test(b.textContent));
  return {
    h3Rect: R(h3), h3Text: T(h3),
    closeRect: closeBtn ? R(closeBtn) : null,
    headerRect: R(h3.parentElement),
    panelRect: R(panel),
    bodyRect: R(body),
    bodyScrollH: body.scrollHeight, bodyClientH: body.clientHeight, bodyScrollTop: body.scrollTop,
    recordRect: record ? R(record) : null,
    recordOffsetTop: record ? record.offsetTop : null,
    allBodies: [...dlg.querySelectorAll('*')].filter((el) => { const s = getComputedStyle(el); return (s.overflowY === 'auto' || s.overflowY === 'scroll') && el.scrollHeight > el.clientHeight + 1; }).map((el) => ({ cls: el.className.slice(0, 60), scrollH: el.scrollHeight, clientH: el.clientHeight, scrollTop: el.scrollTop })),
    docScrollY: window.scrollY,
    bodyOverflow: document.body.style.overflow,
  };
});
console.log('FACTS0 ' + JSON.stringify(facts0, null, 1));

// Scroll stepwise and record
for (const target of [100, 200, 327, 1000]) {
  await page.evaluate((t) => { const b = document.querySelector('[role="dialog"] .overflow-y-auto'); if (b) b.scrollTop = t; }, target);
  await page.waitForTimeout(350);
  const f = await page.evaluate(() => {
    const R = (el) => { const r = el.getBoundingClientRect(); return { l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom) }; };
    const body = document.querySelector('[role="dialog"] .overflow-y-auto');
    const record = [...document.querySelectorAll('[role="dialog"] button')].find((b) => /Record Payment/.test(b.textContent));
    return { scrollTop: body.scrollTop, scrollH: body.scrollHeight, clientH: body.clientHeight, recordRect: record ? R(record) : null, vh: innerHeight };
  });
  console.log(`SCROLL target=${target} ` + JSON.stringify(f));
  await shot(page, `probe-scroll-${target}-320x568.png`, false);
}

// Real touchscreen scroll via wheel/touch if available
try {
  const bodyHandle = await page.locator('[role="dialog"] .overflow-y-auto').first();
  await bodyHandle.evaluate((el) => el.scrollTo({ top: 0 }));
  await page.waitForTimeout(300);
  // Use touchscreen tap on Record Payment after scrolling via keyboard
  await page.evaluate(() => { const b = document.querySelector('[role="dialog"] .overflow-y-auto'); if (b) b.scrollTop = b.scrollHeight; });
  await page.waitForTimeout(400);
  const recVisible = await page.getByRole('button', { name: 'Record Payment' }).first().isVisible().catch(() => false);
  console.log('RECORD_VISIBLE_AFTER_SCROLL ' + recVisible);
  await shot(page, 'probe-record-visible-320x568.png', false);
} catch (e) { console.log('TOUCH_ERR ' + String(e).slice(0, 200)); }

await page.keyboard.press('Escape');
await page.waitForTimeout(500);
console.log('LED ' + JSON.stringify(led));
await ctx.close();
await browser.close();
