// One-off: measure desktop action-button geometry on dev-charges (accepted
// reference) vs registration-charges tabs at 1280.
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { login, desktopCtx, BASE } from './lib.mjs';

const BMR = JSON.parse(fs.readFileSync(path.join('e:\\real-estate-management-system', 'tests', 'mobile-dev-charges-audit', '_bmr.json'), 'utf8')).bmrId;
const VOID_BMR = JSON.parse(fs.readFileSync(path.join('e:\\real-estate-management-system', 'tests', 'mobile-reg-charges-audit', '_bmr.json'), 'utf8')).bmrId;

const browser = await chromium.launch();
try {
  const cookies = await login(browser);
  const ctx = await desktopCtx(browser, cookies, 1280);
  const page = await ctx.newPage();
  const measure = async (tab, bmr) => {
    await page.goto(`${BASE}/bmrs/${bmr}?tab=${tab}`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('main h1', { timeout: 20000 });
    await page.waitForTimeout(600);
    return await page.evaluate(() => {
      const table = document.querySelector('main table');
      if (!table) return null;
      const row = table.querySelector('tbody tr');
      const btns = [...table.querySelectorAll('tbody button')].map((b) => {
        const r = b.getBoundingClientRect();
        return { text: (b.textContent || '').trim().slice(0, 20), h: Math.round(r.height), w: Math.round(r.width) };
      });
      return { rowH: row ? Math.round(row.getBoundingClientRect().height) : null, btns: btns.slice(0, 6) };
    });
  };
  console.log('dev-charges desktop:', JSON.stringify(await measure('dev-charges', BMR)));
  console.log('registration desktop:', JSON.stringify(await measure('registration-charges', VOID_BMR)));
  console.log('docOverflow reg:', await page.evaluate(() => Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth)));
  await ctx.close();
} finally {
  await browser.close();
}
