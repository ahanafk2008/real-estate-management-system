import { chromium } from 'playwright';
import fs from 'node:fs';
const cookies = JSON.parse(fs.readFileSync('tests/mobile-dev-charges-audit/_cookies.json', 'utf8'));
const browser = await chromium.launch({ headless: true });
for (const [w, h] of [[568, 320], [844, 390]]) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, isMobile: true, hasTouch: true, userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/153.0.0.0 Mobile Safari/537.36' });
  await ctx.addCookies(cookies);
  const page = await ctx.newPage();
  await page.goto('http://localhost:3000/financial/dev-charges', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(1500);
  const y0 = await page.evaluate(() => window.scrollY);
  await page.locator('main ul li button').filter({ hasText: /^Details$/ }).first().scrollIntoViewIfNeeded().catch(() => {});
  await page.waitForTimeout(300);
  const y1 = await page.evaluate(() => window.scrollY);
  await page.locator('main ul li button').filter({ hasText: /^Details$/ }).first().click({ timeout: 10000 });
  await page.waitForTimeout(1800);
  const y2 = await page.evaluate(() => window.scrollY);
  const dlgSel = '[role="dialog"] .sheet-panel .overflow-y-auto';
  const body = page.locator(dlgSel).first();
  const box = await body.boundingBox();
  if (box) {
    const cx = box.x + box.width / 2;
    await page.mouse.move(cx, box.y + box.height - 60);
    await page.mouse.down();
    for (let s = 0; s < 10; s++) { await page.mouse.move(cx, box.y + box.height - 60 - (s + 1) * 20, { steps: 2 }); await page.waitForTimeout(40); }
    await page.mouse.up();
    await page.waitForTimeout(400);
  }
  const y3 = await page.evaluate(() => window.scrollY);
  const bodyScroll = await page.evaluate(() => {
    const d = [...document.querySelectorAll('[role="dialog"]')].find((x) => /Development Charge Details/.test((x.querySelector('h3') || {}).textContent || ''));
    const b = d ? d.querySelector('.overflow-y-auto') : null;
    return b ? { top: Math.round(b.scrollTop), h: b.scrollHeight, c: b.clientHeight } : null;
  });
  console.log(w + 'x' + h, JSON.stringify({ yBefore: y0, yAfterScrollIntoView: y1, yAtOpen: y2, yAfterSwipe: y3, body: bodyScroll }));
  await page.screenshot({ path: 'tests/mobile-dev-charges-audit/shots/dialog-swipeverify-' + w + 'x' + h + '.png' });
  await ctx.close();
}
await browser.close();
