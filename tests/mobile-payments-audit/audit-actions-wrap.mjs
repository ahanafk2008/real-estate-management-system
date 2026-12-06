import { chromium } from 'playwright';
import { BASE, login, mobileCtx, PAY_ACTIVE_CHEQUE } from './lib.mjs';

async function checkActionsWrap() {
  const browser = await chromium.launch({ headless: false });
  const cookies = await login(browser);

  const vps = [
    [320, 568], [360, 640], [375, 667], [390, 844],
    [412, 915], [428, 926], [480, 854], [540, 960],
    [568, 320], [640, 360], [667, 375], [812, 375]
  ];

  for (const [w, h] of vps) {
    const ctx = await mobileCtx(browser, cookies, w, h);
    const page = await ctx.newPage();
    await page.goto(BASE + '/financial/payments/' + PAY_ACTIVE_CHEQUE, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(400);

    const data = await page.evaluate(({ vw }) => {
      const actions = Array.from(document.querySelectorAll('main button, main a')).filter(el => {
        const txt = el.textContent.trim();
        return ['Generate Receipt', 'Edit', 'Bounce cheque', 'Refund', 'Cancel payment'].includes(txt);
      }).map(el => {
        const r = el.getBoundingClientRect();
        return {
          text: el.textContent.trim(),
          tag: el.tagName,
          left: Math.round(r.left),
          right: Math.round(r.right),
          top: Math.round(r.top),
          width: Math.round(r.width),
          outside: r.right > vw || r.left < 0,
        };
      });

      return {
        docScrollW: document.documentElement.scrollWidth,
        actions,
      };
    }, { vw: w });

    const overflowing = data.actions.filter(a => a.outside).map(a => `${a.text} (r=${a.right})`);
    console.log(`[${w}x${h}] docW=${data.docScrollW} | Overflowing: ${overflowing.length ? overflowing.join(', ') : 'NONE'}`);

    await ctx.close();
  }

  await browser.close();
}
checkActionsWrap().catch(console.error);
