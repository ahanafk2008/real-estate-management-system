import { chromium } from 'playwright';
import fs from 'node:fs';
import { BASE, mobileCtx, settle, shot, PAY_ACTIVE_CHEQUE, OUT } from './lib.mjs';
import path from 'node:path';
const cookies = JSON.parse(fs.readFileSync(path.join(OUT, '_cookies.json'), 'utf8'));
const browser = await chromium.launch({ headless: false });
for (const [w, h] of [[320, 568], [390, 844], [568, 320]]) {
  const ctx = await mobileCtx(browser, cookies, w, h);
  const page = await ctx.newPage();
  const pairs = [['cancel', 'Cancel payment'], ['bounce', 'Bounce cheque'], ['receipt', 'Generate Receipt']];
  for (const [name, btn] of pairs) {
    await page.goto(BASE + '/financial/payments/' + PAY_ACTIVE_CHEQUE, { waitUntil: 'domcontentloaded' });
    await settle(page, null); await page.waitForTimeout(300);
    const b = page.getByRole('button', { name: btn }).first();
    try { await b.tap({ timeout: 5000 }); } catch { await b.click(); }
    await page.waitForSelector('[role="dialog"][data-state="open"]', { timeout: 8000 });
    await page.waitForTimeout(400);
    await shot(page, `gate-open-${name}-${w}x${h}.png`, false);
    await page.keyboard.press('Escape'); await page.waitForTimeout(350);
  }
  await ctx.close();
}
await browser.close();
console.log('done');
