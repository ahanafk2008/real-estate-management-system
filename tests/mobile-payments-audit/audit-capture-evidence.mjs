import { chromium } from 'playwright';
import { BASE, login, mobileCtx, PAY_ACTIVE, PAY_ACTIVE_CHEQUE, SHOTS } from './lib.mjs';

async function captureEvidence() {
  const browser = await chromium.launch({ headless: false });
  const cookies = await login(browser);

  // 1. Detail action overflow at 320x568 and 375x667
  for (const [w, h] of [[320, 568], [375, 667]]) {
    const ctx = await mobileCtx(browser, cookies, w, h);
    const page = await ctx.newPage();
    await page.goto(BASE + '/financial/payments/' + PAY_ACTIVE_CHEQUE, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${SHOTS}/detail-actions-overflow-${w}x${h}.png` });
    await ctx.close();
  }

  // 2. Receipt Dialog overflow at 320x568
  {
    const ctx = await mobileCtx(browser, cookies, 320, 568);
    const page = await ctx.newPage();
    await page.goto(BASE + '/financial/payments/' + PAY_ACTIVE, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(400);
    await page.getByRole('button', { name: 'Generate Receipt' }).click();
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${SHOTS}/receipt-dialog-320x568.png` });
    await ctx.close();
  }

  // 3. Cancel confirmation dialog in short landscape (568x320)
  {
    const ctx = await mobileCtx(browser, cookies, 568, 320);
    const page = await ctx.newPage();
    await page.goto(BASE + '/financial/payments/' + PAY_ACTIVE_CHEQUE, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(400);
    await page.getByRole('button', { name: 'Cancel payment' }).click();
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${SHOTS}/cancel-dialog-short-landscape-568x320.png` });
    await ctx.close();
  }

  console.log('Key evidence screenshots successfully taken!');
  await browser.close();
}
captureEvidence().catch(console.error);
