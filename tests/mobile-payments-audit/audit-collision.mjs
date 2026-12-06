import { chromium } from 'playwright';
import { BASE, login, mobileCtx, PAY_ACTIVE_CHEQUE } from './lib.mjs';

async function checkOverlap() {
  const browser = await chromium.launch({ headless: false });
  const cookies = await login(browser);
  const ctx = await mobileCtx(browser, cookies, 320, 568);
  const page = await ctx.newPage();
  await page.goto(BASE + '/financial/payments/' + PAY_ACTIVE_CHEQUE, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(500);

  const els = await page.evaluate(() => {
    const list = Array.from(document.querySelectorAll('main *')).filter(el => {
      const s = getComputedStyle(el);
      return s.display !== 'none' && s.visibility !== 'hidden' && el.offsetWidth > 0;
    }).map(el => {
      const r = el.getBoundingClientRect();
      return {
        tag: el.tagName,
        cls: el.className,
        text: el.textContent?.trim().slice(0, 30),
        r: { top: r.top, left: r.left, bottom: r.bottom, right: r.right, w: r.width, h: r.height }
      };
    });
    return list;
  });

  const interactives = els.filter(e => ['BUTTON', 'A', 'INPUT', 'SELECT', 'TEXTAREA'].includes(e.tag));
  const collisions = [];
  for (let i = 0; i < interactives.length; i++) {
    for (let j = i + 1; j < interactives.length; j++) {
      const a = interactives[i];
      const b = interactives[j];
      // Skip child/parent containment (e.g. <a> containing <button> or icon)
      const overlapX = Math.max(0, Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left));
      const overlapY = Math.max(0, Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top));
      if (overlapX > 2 && overlapY > 2) {
        collisions.push({ a: `${a.tag} (${a.text})`, b: `${b.tag} (${b.text})`, overlapX, overlapY });
      }
    }
  }
  console.log('Interactive element collisions on Detail (320x568):', collisions);
  await browser.close();
}
checkOverlap().catch(console.error);
