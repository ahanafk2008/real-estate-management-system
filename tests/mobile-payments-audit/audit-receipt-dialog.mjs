import { chromium } from 'playwright';
import { BASE, login, mobileCtx, PAY_ACTIVE, PAY_ACTIVE_CHEQUE, PAY_EDIT, BMR_ACTIVE, SHOTS } from './lib.mjs';

async function testReceiptDialog() {
  const browser = await chromium.launch({ headless: false });
  const cookies = await login(browser);

  const vps = [
    [320, 568],
    [360, 640],
    [390, 844],
    [568, 320],
    [640, 360],
  ];

  console.log('--- TESTING RECEIPT DIALOG (PdfSheet) ON PAYMENT DETAIL ---');
  for (const [w, h] of vps) {
    const ctx = await mobileCtx(browser, cookies, w, h);
    const page = await ctx.newPage();
    await page.goto(BASE + '/financial/payments/' + PAY_ACTIVE, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(500);

    // Click 'Generate Receipt' button
    const receiptBtn = page.getByRole('button', { name: 'Generate Receipt' });
    await receiptBtn.click();
    await page.waitForTimeout(400);

    const dialogState = await page.evaluate(({ vw, vh }) => {
      const panel = document.querySelector('.sheet-panel');
      const overlay = document.querySelector('.sheet-overlay');
      if (!panel) return { error: 'Panel not found' };
      const pr = panel.getBoundingClientRect();
      const cancelBtn = Array.from(panel.querySelectorAll('button')).find(b => b.textContent.trim() === 'Cancel');
      const shareBtn = Array.from(panel.querySelectorAll('button')).find(b => b.textContent.includes('Share'));
      const genBtn = Array.from(panel.querySelectorAll('button')).find(b => b.textContent.includes('Generate'));

      return {
        vw, vh,
        panelRect: { left: Math.round(pr.left), top: Math.round(pr.top), right: Math.round(pr.right), bottom: Math.round(pr.bottom), width: Math.round(pr.width), height: Math.round(pr.height) },
        panelOutsideVp: pr.right > vw || pr.left < 0 || pr.bottom > vh || pr.top < 0,
        cancelVisible: cancelBtn ? isVisibleInPanel(cancelBtn, panel, vh) : false,
        shareVisible: shareBtn ? isVisibleInPanel(shareBtn, panel, vh) : false,
        genVisible: genBtn ? isVisibleInPanel(genBtn, panel, vh) : false,
        docScrollW: document.documentElement.scrollWidth,
      };

      function isVisibleInPanel(el, p, vh) {
        const r = el.getBoundingClientRect();
        return r.bottom <= vh && r.top >= 0 && r.right <= window.innerWidth && r.left >= 0;
      }
    }, { vw: w, vh: h });

    console.log(`Receipt Dialog [${w}x${h}]:`, dialogState);

    await page.screenshot({ path: `${SHOTS}/receipt-dialog-${w}x${h}.png` });

    // Test tapping cancel
    const cancelBtn = page.getByRole('button', { name: 'Cancel' }).last();
    await cancelBtn.click();
    await page.waitForTimeout(300);

    await ctx.close();
  }

  await browser.close();
}

testReceiptDialog().catch(e => { console.error(e); process.exit(1); });
