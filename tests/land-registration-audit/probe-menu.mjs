// BMR More-menu probe: the earlier sweep measured the FIRST .popover in the
// DOM (the notifications bell, inert/hidden), not the BMR More menu. This
// script anchors on the popover that is a sibling of the More trigger.
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { login, mobileCtx, desktopCtx, writeJson, shot, BASE, OUT } from './lib.mjs';

const ids = JSON.parse(fs.readFileSync(path.join(OUT, '_ids.json'), 'utf8'));

function menuFactsFn() {
  const T = (el) => (el ? (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 30) : null);
  const R = (el) => { const r = el.getBoundingClientRect(); return { l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom), w: Math.round(r.width), h: Math.round(r.height) }; };
  const vis = (el) => {
    if (!el) return false;
    const s = getComputedStyle(el);
    if (s.visibility === 'hidden' || s.display === 'none' || Number(s.opacity) === 0) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0.5 && r.height > 0.5;
  };
  const moreBtn = [...document.querySelectorAll('button')].find((b) => (b.textContent || '').trim().startsWith('More'));
  const pop = moreBtn && moreBtn.parentElement ? moreBtn.parentElement.querySelector('.popover') : null;
  const out = { moreFound: !!moreBtn, popFound: !!pop, open: pop ? pop.getAttribute('data-open') === 'true' : false };
  if (moreBtn) out.moreRect = R(moreBtn);
  if (!pop) return out;
  const r = R(pop);
  const cs = getComputedStyle(pop);
  out.rect = r;
  out.inH = r.l >= -1 && r.r <= innerWidth + 1;
  out.inV = r.t >= -1 && r.b <= innerHeight + 1;
  out.computed = { visibility: cs.visibility, opacity: cs.opacity, pointerEvents: cs.pointerEvents };
  out.style = { left: pop.style.left || null, right: pop.style.right || null, top: pop.style.top || null };
  out.items = [...pop.querySelectorAll('a, button')].map((el) => ({ text: T(el), rect: R(el), vis: vis(el) }));
  return out;
}

const browser = await chromium.launch();
const cookies = await login(browser, true);
const res = {};
for (const w of [320, 390, 440, 1280]) {
  const ctx = w >= 768 ? await desktopCtx(browser, cookies, w, 900) : await mobileCtx(browser, cookies, w);
  const page = await ctx.newPage();
  const errs = [];
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text().slice(0, 160)); });
  page.on('pageerror', (e) => errs.push(String(e).slice(0, 160)));
  await page.goto(`${BASE}/bmrs/${ids.bmr}?tab=land-registration`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('main h1', { timeout: 30000 });
  await page.waitForTimeout(600);
  res[`closed-${w}`] = await page.evaluate(menuFactsFn);
  const more = page.locator('main button:visible').filter({ hasText: /^More$/ }).first();
  await more.click();
  await page.waitForTimeout(450);
  res[`open-${w}`] = await page.evaluate(menuFactsFn);
  await shot(page, `menu-open-${w}.png`);
  await page.mouse.click(4, 4);
  await page.waitForTimeout(400);
  res[`reclosed-${w}`] = await page.evaluate(menuFactsFn);
  res[`errs-${w}`] = errs.slice(0, 5);
  await ctx.close();
}
writeJson('probe-menu-results.json', res);
await browser.close();
console.log('MENU PROBE DONE');
