import { chromium } from 'playwright';
import { BASE, login, mobileCtx, PAY_ACTIVE, PAY_ACTIVE_CHEQUE, SHOTS } from './lib.mjs';

async function checkDialogs() {
  const browser = await chromium.launch({ headless: false });
  const cookies = await login(browser);

  const shortLandscapeVps = [
    [568, 320],
    [640, 360],
    [667, 375],
  ];

  for (const [w, h] of shortLandscapeVps) {
    const ctx = await mobileCtx(browser, cookies, w, h);
    const page = await ctx.newPage();
    // PAY_ACTIVE_CHEQUE has both 'Bounce cheque' and 'Cancel payment' enabled
    await page.goto(BASE + '/financial/payments/' + PAY_ACTIVE_CHEQUE, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(500);

    // Open Cancel payment dialog
    const cancelBtn = page.getByRole('button', { name: 'Cancel payment' });
    await cancelBtn.click();
    await page.waitForTimeout(400);

    const cancelDialogState = await page.evaluate(({ vh, vw }) => {
      const panel = document.querySelector('.sheet-panel');
      const pr = panel?.getBoundingClientRect();
      const textarea = panel?.querySelector('textarea');
      const tr = textarea?.getBoundingClientRect();
      const confirmBtn = Array.from(panel ? panel.querySelectorAll('button') : []).find(b => b.textContent.includes('Cancel payment'));
      const cbr = confirmBtn?.getBoundingClientRect();

      // Check inner scroller
      const body = panel?.querySelector('.overflow-y-auto');

      return {
        pr: { top: Math.round(pr?.top || 0), bottom: Math.round(pr?.bottom || 0), height: Math.round(pr?.height || 0) },
        tr: { top: Math.round(tr?.top || 0), bottom: Math.round(tr?.bottom || 0) },
        cbr: { top: Math.round(cbr?.top || 0), bottom: Math.round(cbr?.bottom || 0) },
        textareaInInitialView: tr ? (tr.bottom <= vh && tr.top >= 0) : false,
        confirmInInitialView: cbr ? (cbr.bottom <= vh && cbr.top >= 0) : false,
        bodyHasScroll: body ? body.scrollHeight > body.clientHeight : false,
      };
    }, { vh: h, vw: w });

    console.log(`Cancel Dialog [${w}x${h}]:`, cancelDialogState);
    await page.screenshot({ path: `${SHOTS}/cancel-dialog-${w}x${h}.png` });

    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);

    await ctx.close();
  }

  await browser.close();
}
checkDialogs().catch(console.error);
