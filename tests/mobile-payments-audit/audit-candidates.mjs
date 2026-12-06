import { chromium } from 'playwright';
import { BASE, login, mobileCtx, PAY_ACTIVE, PAY_ACTIVE_CHEQUE, PAY_EDIT, BMR_ACTIVE, PORTRAIT, LANDSCAPE } from './lib.mjs';

async function main() {
  const browser = await chromium.launch({ headless: false });
  const cookies = await login(browser);

  // Critical viewports to check:
  // 320x568, 360x640, 375x667, 390x844, 412x915, 568x320, 640x360, 812x375
  const sampleVps = [
    [320, 568],
    [360, 640],
    [375, 667],
    [390, 844],
    [412, 915],
    [568, 320],
    [640, 360],
    [812, 375],
  ];

  console.log('--- STARTING TARGETED AUDIT ON CANDIDATE 1 (Edit form target list) ---');
  for (const [w, h] of sampleVps) {
    const ctx = await mobileCtx(browser, cookies, w, h);
    const page = await ctx.newPage();
    await page.goto(BASE + '/financial/payments/' + PAY_EDIT + '/edit', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(500);

    const res = await page.evaluate(({ vw, vh }) => {
      // Find the scroll container for targets
      const container = document.querySelector('.max-h-\\[60vh\\]');
      if (!container) return { error: 'No container' };
      const cr = container.getBoundingClientRect();
      const rows = Array.from(container.children);
      const rowInfo = rows.map((r, i) => {
        const checkbox = r.querySelector('input[type="checkbox"]');
        const textDiv = r.querySelector('div.min-w-0');
        const inputDiv = r.querySelector('div.w-32');
        const input = inputDiv?.querySelector('input');
        return {
          idx: i,
          rect: r.getBoundingClientRect(),
          checkboxRect: checkbox?.getBoundingClientRect(),
          textRect: textDiv?.getBoundingClientRect(),
          inputDivRect: inputDiv?.getBoundingClientRect(),
          inputRect: input?.getBoundingClientRect(),
          overflowingRight: r.getBoundingClientRect().right > cr.right,
          overflowingViewport: r.getBoundingClientRect().right > vw,
        };
      });
      return {
        cr,
        docScrollW: document.documentElement.scrollWidth,
        rowInfo: rowInfo.slice(0, 3),
      };
    }, { vw: w, vh: h });

    console.log(`Edit Targets [${w}x${h}]: docScrollW=${res.docScrollW}, cr.w=${Math.round(res.cr?.width || 0)}`);
    for (const r of (res.rowInfo || [])) {
      if (r.inputDivRect) {
        console.log(`  Row ${r.idx}: row.r=${Math.round(r.rect.right)}, cr.r=${Math.round(res.cr.right)}, input.r=${Math.round(r.inputDivRect.right)}`);
      }
    }
    await ctx.close();
  }

  await browser.close();
}

main().catch(e => { console.error(e); process.exit(1); });
