// AUDIT-ONLY: precise touch-swipe test on the allocation table at 320px.
// Verifies the swipe point is really inside the scrollable wrapper (elementFromPoint).
import { chromium } from '@playwright/test';
import { BASE, mobileCtx, cachedCookies, login, writeJson, shot } from './lib.mjs';

const DETAIL_227 = '/financial/settlements/25737291-9771-41ae-a1ec-86bddcbbade3';

async function swipe(cdp, from, to, steps = 16) {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: from.x, y: from.y, id: 0 }] });
  for (let i = 1; i <= steps; i++) {
    const x = from.x + ((to.x - from.x) * i) / steps;
    const y = from.y + ((to.y - from.y) * i) / steps;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y, id: 0 }] });
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

async function main() {
  const browser = await chromium.launch();
  let cookies = cachedCookies();
  let ctx = await mobileCtx(browser, cookies, 320, 568);
  let page = await ctx.newPage();
  await page.goto(BASE + DETAIL_227, { waitUntil: 'domcontentloaded' });
  if (/Sign in/i.test(await page.evaluate(() => document.body.innerText.slice(0, 200)))) {
    await ctx.close();
    cookies = await login(browser);
    ctx = await mobileCtx(browser, cookies, 320, 568);
    page = await ctx.newPage();
    await page.goto(BASE + DETAIL_227, { waitUntil: 'domcontentloaded' });
  }
  await page.waitForTimeout(1800);
  const cdp = await page.context().newCDPSession(page);

  // Scroll the allocation wrapper (the one wrapping the table) into view.
  const info = await page.evaluate(() => {
    const table = document.querySelector('main table');
    const wrap = table.closest('.overflow-x-auto');
    wrap.setAttribute('data-audit-wrap', '1');
    const r = wrap.getBoundingClientRect();
    return { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right), cw: wrap.clientWidth, sw: wrap.scrollWidth };
  });
  // Put a row of the wrapper near the middle of the viewport.
  await page.evaluate(() => {
    const wrap = document.querySelector('[data-audit-wrap]');
    const r = wrap.getBoundingClientRect();
    window.scrollBy(0, r.top - 150);
  });
  await page.waitForTimeout(600);
  const point = await page.evaluate(() => {
    const wrap = document.querySelector('[data-audit-wrap]');
    const r = wrap.getBoundingClientRect();
    const y = Math.round(Math.min(Math.max(r.top + 40, 80), window.innerHeight - 80));
    const x = Math.round(r.left + r.width / 2);
    const el = document.elementFromPoint(x, y);
    return {
      x, y, wrapRect: { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right) },
      hit: el ? `${el.tagName.toLowerCase()}.${(el.className || '').toString().slice(0, 40)}` : null,
      hitInsideWrap: el ? wrap.contains(el) : false,
      innerHeight: window.innerHeight,
    };
  });
  const out = { wrapper: info, point, steps: [] };
  console.log('wrapper', JSON.stringify(info));
  console.log('point', JSON.stringify(point));

  const read = () => page.evaluate(() => {
    const wrap = document.querySelector('[data-audit-wrap]');
    return {
      scrollLeft: wrap.scrollLeft,
      tableScrollLeftAll: Array.from(document.querySelectorAll('main .overflow-x-auto')).map((e) => e.scrollLeft),
      docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      scrollY: Math.round(window.scrollY),
      scrollX: Math.round(window.scrollX),
      lastCellVisible: (() => {
        const tds = document.querySelectorAll('[data-audit-wrap] tbody tr:first-child td');
        const last = tds[tds.length - 1];
        if (!last) return null;
        const r = last.getBoundingClientRect();
        return { right: Math.round(r.right), inViewport: r.right <= window.innerWidth + 1 && r.left >= -1 };
      })(),
    };
  });

  if (point.hitInsideWrap) {
    for (let i = 0; i < 3; i++) {
      await swipe(cdp, { x: point.x + 90, y: point.y }, { x: point.x - 120, y: point.y });
      await page.waitForTimeout(600);
      out.steps.push({ g: `left-${i + 1}`, ...(await read()) });
    }
    await swipe(cdp, { x: point.x - 90, y: point.y }, { x: point.x + 120, y: point.y });
    await page.waitForTimeout(600);
    out.steps.push({ g: 'right-1', ...(await read()) });
    await shot(page, 'mobile-320-table-swiped.png', false);
  }
  for (const s of out.steps) console.log(JSON.stringify(s));
  writeJson('probe-swipe2.json', out);
  await browser.close();
}
main().catch((e) => { console.error('FATAL', e); process.exit(1); });
