import { chromium } from 'playwright';
import { BASE, login, mobileCtx, PAY_ACTIVE_CHEQUE } from './lib.mjs';

async function checkPortraitCancel() {
  const browser = await chromium.launch({ headless: false });
  const cookies = await login(browser);
  const vps = [[320, 568], [360, 640], [375, 667], [390, 844]];

  for (const [w, h] of vps) {
    const ctx = await mobileCtx(browser, cookies, w, h);
    const page = await ctx.newPage();
    await page.goto(BASE + '/financial/payments/' + PAY_ACTIVE_CHEQUE, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(500);

    const cancelBtn = page.getByRole('button', { name: 'Cancel payment' });
    let clickErr = null;
    try {
      await cancelBtn.click({ timeout: 2000 });
    } catch (e) {
      clickErr = e.message;
    }

    if (clickErr) {
      console.log(`[${w}x${h}] Cancel payment button click failed:`, clickErr.split('\n')[0]);
      // Scroll document horizontally to see it
      await page.evaluate(() => window.scrollTo(549, 0));
      await page.waitForTimeout(200);
      try {
        await cancelBtn.click({ timeout: 2000 });
        console.log(`[${w}x${h}] Clicked after scroll!`);
      } catch (e) {
        console.log(`[${w}x${h}] Still failed after scroll:`, e.message.split('\n')[0]);
      }
    } else {
      console.log(`[${w}x${h}] Cancel payment button clicked directly!`);
    }

    const modalState = await page.evaluate(({ vw, vh }) => {
      const panel = document.querySelector('.sheet-panel');
      if (!panel) return { open: false };
      const pr = panel.getBoundingClientRect();
      return {
        open: true,
        panelRect: { left: Math.round(pr.left), right: Math.round(pr.right), top: Math.round(pr.top), bottom: Math.round(pr.bottom), w: Math.round(pr.width), h: Math.round(pr.height) },
        outsideH: pr.right > vw || pr.left < 0,
        outsideV: pr.bottom > vh || pr.top < 0,
        docScrollW: document.documentElement.scrollWidth,
      };
    }, { vw: w, vh: h });
    console.log(`[${w}x${h}] Modal state:`, modalState);

    await ctx.close();
  }
  await browser.close();
}
checkPortraitCancel().catch(console.error);
