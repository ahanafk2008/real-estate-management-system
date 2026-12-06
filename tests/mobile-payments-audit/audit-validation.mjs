import { chromium } from 'playwright';
import { BASE, login, mobileCtx, BMR_ACTIVE, SHOTS } from './lib.mjs';

async function checkValidationBreakage() {
  const browser = await chromium.launch({ headless: false });
  const cookies = await login(browser);
  const vps = [[320, 568], [568, 320]];

  for (const [w, h] of vps) {
    const ctx = await mobileCtx(browser, cookies, w, h);
    const page = await ctx.newPage();
    await page.goto(BASE + '/financial/payments/new?bmr=' + BMR_ACTIVE, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(500);

    // Enter invalid amount '1500.005'
    const amtInput = page.getByPlaceholder('0.00');
    await amtInput.fill('1500.005');
    await page.waitForTimeout(300);

    const valState1 = await page.evaluate(({ vw }) => {
      const err = document.querySelector('[role="alert"], .text-danger');
      const er = err?.getBoundingClientRect();
      const actions = document.querySelector('#wizard-actions');
      const ar = actions?.getBoundingClientRect();
      return {
        errText: err?.textContent,
        errRect: er ? { left: Math.round(er.left), right: Math.round(er.right), w: Math.round(er.width) } : null,
        errOverflows: er ? er.right > vw : false,
        actionsRect: ar ? { left: Math.round(ar.left), right: Math.round(ar.right), w: Math.round(ar.width) } : null,
        actionsOverflows: ar ? ar.right > vw : false,
        docScrollW: document.documentElement.scrollWidth,
      };
    }, { vw: w });
    console.log(`[${w}x${h}] Invalid amount error:`, valState1);

    // Enter excessive amount '999999999'
    await amtInput.fill('999999999');
    await page.waitForTimeout(300);

    const valState2 = await page.evaluate(({ vw }) => {
      const banner = document.querySelector('.bg-danger-soft');
      const br = banner?.getBoundingClientRect();
      return {
        bannerText: banner?.textContent?.slice(0, 60),
        bannerRect: br ? { left: Math.round(br.left), right: Math.round(br.right), w: Math.round(br.width) } : null,
        bannerOverflows: br ? br.right > vw : false,
        docScrollW: document.documentElement.scrollWidth,
      };
    }, { vw: w });
    console.log(`[${w}x${h}] Exceeds balance banner:`, valState2);

    await ctx.close();
  }

  await browser.close();
}
checkValidationBreakage().catch(console.error);
