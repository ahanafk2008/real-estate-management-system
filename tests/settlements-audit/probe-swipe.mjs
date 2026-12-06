// AUDIT-ONLY: real touch swipe test at 320px (CDP Input.dispatchTouchEvent) on
// the settlement detail allocation table + page scroll / nested scroll checks.
import { chromium } from '@playwright/test';
import { BASE, mobileCtx, cachedCookies, login, writeJson, shot } from './lib.mjs';

const DETAIL_227 = '/financial/settlements/25737291-9771-41ae-a1ec-86bddcbbade3';

async function swipe(cdp, from, to, steps = 14) {
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ x: from.x, y: from.y, id: 0 }],
  });
  for (let i = 1; i <= steps; i++) {
    const x = from.x + ((to.x - from.x) * i) / steps;
    const y = from.y + ((to.y - from.y) * i) / steps;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y, id: 0 }] });
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

async function read(page) {
  return page.evaluate(() => ({
    docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    bodyScrollWidth: document.body.scrollWidth,
    scrollY: Math.round(window.scrollY),
    scrollX: Math.round(window.scrollX),
    tableScrollLeft: Array.from(document.querySelectorAll('main .overflow-x-auto')).map((el) => el.scrollLeft),
    tableBoxes: Array.from(document.querySelectorAll('main .overflow-x-auto')).map((el) => {
      const r = el.getBoundingClientRect();
      return { left: Math.round(r.left), right: Math.round(r.right), cw: el.clientWidth, sw: el.scrollWidth };
    }),
    locked: document.body.style.overflow,
  }));
}

async function main() {
  const browser = await chromium.launch();
  const cookies = cachedCookies();
  const ctx = await mobileCtx(browser, cookies, 320, 568);
  let page = await ctx.newPage();
  await page.goto(BASE + DETAIL_227, { waitUntil: 'domcontentloaded' });
  if (/Sign in/i.test(await page.evaluate(() => document.body.innerText.slice(0, 200)))) {
    await ctx.close();
    const c2 = await mobileCtx(browser, await login(browser), 320, 568);
    page = await c2.newPage();
    await page.goto(BASE + DETAIL_227, { waitUntil: 'domcontentloaded' });
  }
  await page.waitForTimeout(1800);
  const cdp = await page.context().newCDPSession(page);
  const out = { start: await read(page), steps: [] };
  await page.evaluate(() => document.querySelector('main .overflow-x-auto')?.scrollIntoView({ block: 'center' }));
  await page.waitForTimeout(700);
  const box = await page.evaluate(() => {
    const el = document.querySelector('main .overflow-x-auto');
    const r = el.getBoundingClientRect();
    const y = Math.min(Math.max(Math.round(r.top + 30), 60), window.innerHeight - 60);
    return { x: Math.round(r.left + r.width / 2), y, top: Math.round(r.top), height: Math.round(r.height) };
  });
  out.box = box;
  console.log('box', JSON.stringify(box), 'innerHeight', await page.evaluate(() => window.innerHeight));
  for (let i = 0; i < 3; i++) {
    await swipe(cdp, { x: box.x + 100, y: box.y }, { x: box.x - 120, y: box.y });
    await page.waitForTimeout(500);
    out.steps.push({ gesture: `table-swipe-left-${i + 1}`, ...(await read(page)) });
  }
  await shot(page, 'mobile-320-after-table-swipe.png', true);
  await swipe(cdp, { x: 160, y: 480 }, { x: 160, y: 160 });
  await page.waitForTimeout(600);
  out.steps.push({ gesture: 'page-swipe-up', ...(await read(page)) });
  await swipe(cdp, { x: 300, y: 500 }, { x: 40, y: 500 });
  await page.waitForTimeout(600);
  out.steps.push({ gesture: 'page-swipe-left-background', ...(await read(page)) });
  await swipe(cdp, { x: box.x + 100, y: box.y }, { x: box.x - 130, y: box.y });
  await page.waitForTimeout(500);
  out.steps.push({ gesture: 'table-swipe-left-again', ...(await read(page)) });
  await swipe(cdp, { x: box.x - 100, y: box.y }, { x: box.x + 130, y: box.y });
  await page.waitForTimeout(500);
  out.steps.push({ gesture: 'table-swipe-right', ...(await read(page)) });
  console.log(JSON.stringify(out.steps, null, 1));
  writeJson('probe-swipe.json', out);
  await browser.close();
}
main().catch((e) => { console.error('FATAL', e); process.exit(1); });
