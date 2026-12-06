// AUDIT-ONLY: cancelled-tab row dates (per-settlement pairing) + settlement PDF
// generated for a false-positive payment id (read-only document generation).
import { chromium } from '@playwright/test';
import { BASE, desktopCtx, cachedCookies, login, writeJson, shot } from './lib.mjs';

const FALSE_POSITIVE = 'e1642ada-5236-4b78-bd14-1358a6212e5a'; // BMR 307 installment payment

async function main() {
  const browser = await chromium.launch();
  let cookies = cachedCookies();
  let ctx = await desktopCtx(browser, cookies, 1440, 900);
  let page = await ctx.newPage();
  await page.goto(`${BASE}/financial/settlements`, { waitUntil: 'domcontentloaded' });
  if (/Sign in/i.test(await page.evaluate(() => document.body.innerText.slice(0, 200)))) {
    await ctx.close();
    cookies = await login(browser);
    ctx = await desktopCtx(browser, cookies, 1440, 900);
    page = await ctx.newPage();
  }
  // 1) cancelled tab rows
  await page.goto(`${BASE}/financial/settlements?status=cancelled`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1500);
  const rows = await page.evaluate(() =>
    Array.from(document.querySelectorAll('main table tbody tr')).map((tr) =>
      Array.from(tr.querySelectorAll('td')).map((td) => td.textContent.trim().replace(/\s+/g, ' '))));
  console.log('CANCELLED TAB ROWS:');
  for (const r of rows) console.log('  ', JSON.stringify(r));

  // 2) settlement PDF for a false-positive payment id
  await page.goto(`${BASE}/financial/settlements/${FALSE_POSITIVE}`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1600);
  const out = { cancelledRows: rows, pdf: {} };
  const genBtn = page.getByRole('button', { name: /Generate PDF/i }).first();
  await genBtn.click();
  await page.waitForTimeout(900);
  out.pdf.dialogOpen = await page.evaluate(() => !!document.querySelector('.sheet-overlay'));
  const gen2 = page.getByRole('button', { name: /^Generate \(/ }).first();
  await gen2.click();
  await page.waitForTimeout(6000);
  const state = await page.evaluate(() => {
    const scope = document.querySelector('.sheet-overlay');
    return {
      text: scope ? scope.innerText.replace(/\s+/g, ' ').slice(0, 500) : null,
      downloadBtn: !!Array.from(document.querySelectorAll('button')).find((b) => /Download PDF/.test(b.textContent)),
      error: scope ? /error|failed|not found/i.test(scope.innerText) : false,
    };
  });
  out.pdf.state = state;
  console.log('PDF (false-positive settlement statement):', JSON.stringify(state));
  await shot(page, 'pdf-false-positive.png', false);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(600);
  writeJson('probe-cancelled-pdf.json', out);
  await ctx.close();
  await browser.close();
}
main().catch((e) => { console.error('ERR', e.message); process.exit(1); });
