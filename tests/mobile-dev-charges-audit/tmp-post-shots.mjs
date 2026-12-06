import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
const OUT = path.join('e:\\real-estate-management-system', 'tests', 'mobile-dev-charges-audit');
const BASE = 'http://localhost:3000';
const UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/153.0.0.0 Mobile Safari/537.36';
const BMR = JSON.parse(fs.readFileSync(path.join(OUT, '_bmr.json'), 'utf8')).bmrId;
const cookies = JSON.parse(fs.readFileSync(path.join(OUT, '_cookies.json'), 'utf8'));
const browser = await chromium.launch({ headless: true });

async function shot(w, h, isMobile, tag) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: isMobile ? 3 : 1, isMobile, hasTouch: isMobile, userAgent: isMobile ? UA : undefined, locale: 'en-US' });
  await ctx.addCookies(cookies);
  const page = await ctx.newPage();
  await page.goto(BASE + '/bmrs/' + BMR + '?tab=dev-charges', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(2200);
  await page.screenshot({ path: path.join(OUT, 'post-fix-' + tag + '-' + w + '.png'), fullPage: true });
  const geo = await page.evaluate(() => ({ over: Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth), table: !!document.querySelector('main table') && getComputedStyle(document.querySelector('main table').closest('div')).display !== 'none', cards: !!document.querySelector('main ul.lg\\:hidden') }));
  console.log(tag + ' ' + w + ' ' + JSON.stringify(geo));
  if (isMobile && w === 390) {
    await page.getByRole('button', { name: 'BMR section' }).click();
    await page.waitForTimeout(500);
    await page.screenshot({ path: path.join(OUT, 'post-fix-sectionnav-390.png') });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    const add = page.locator('main button').filter({ hasText: /Add charge/ }).first();
    await add.click();
    await page.waitForTimeout(700);
    await page.screenshot({ path: path.join(OUT, 'post-fix-add-390.png') });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(500);
    const edit = page.locator('main button:visible').filter({ hasText: /^Edit$/ }).first();
    if (await edit.isVisible().catch(() => false)) {
      await edit.click();
      await page.waitForTimeout(700);
      await page.screenshot({ path: path.join(OUT, 'post-fix-edit-390.png') });
      await page.keyboard.press('Escape');
    }
  }
  await ctx.close();
}

await shot(390, 844, true, 'mobile');
await shot(768, 1024, true, 'tablet');
await shot(1280, 800, false, 'desktop');
await browser.close();
console.log('DONE');
