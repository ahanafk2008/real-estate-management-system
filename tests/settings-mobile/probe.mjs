import { chromium } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const BASE = 'http://localhost:3000';
const OUT = 'e:\\real-estate-management-system\\tests\\settings-mobile\\probe';
fs.mkdirSync(OUT, { recursive: true });

async function staffLogin(page) {
  await page.goto(BASE + '/login');
  await page.fill('input[name="email"]', 'staff@rems-dev.test');
  await page.fill('input[name="password"]', 'password123');
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/dashboard/, { timeout: 60000 });
}

const WIDTHS = [320, 390, 440, 1280];

for (const w of WIDTHS) {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: w, height: 844 }, isMobile: w < 768, hasTouch: w < 768 });
  const page = await ctx.newPage();
  const cerrs = [];
  const perrs = [];
  page.on('console', (m) => { if (m.type() === 'error') cerrs.push(m.text().slice(0, 200)); });
  page.on('pageerror', (e) => perrs.push(String(e?.message ?? e).slice(0, 200)));
  await staffLogin(page);
  for (const route of ['/settings', '/settings/notifications', '/account', '/account?section=security', '/account?section=preferences', '/account?section=activity', '/account?section=team']) {
    await page.goto(BASE + route);
    await page.waitForLoadState('domcontentloaded');
    try { await page.locator('main h1').waitFor({ timeout: 15000 }); } catch {}
    const h1 = await page.locator('main h1').first().textContent().catch(() => '(no h1)');
    const docOver = await page.evaluate(() => Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth));
    const inner = await page.locator('main *').evaluateAll((els) => els.length === 0 ? 0 : Math.max(0, ...els.map((el) => el.scrollWidth - el.clientWidth))).catch(() => -1);
    const boxes = await page.locator('main a:visible, main button:visible').evaluateAll((els) => els.slice(0, 60).map((el) => {
      const r = el.getBoundingClientRect();
      const t = (el.textContent || '').trim().slice(0, 40).replace(/\s+/g, ' ');
      return `${t} => ${Math.round(r.width)}x${Math.round(r.height)} @(${Math.round(r.left)},${Math.round(r.top)})`;
    })).catch((e) => ['eval-err ' + String(e).slice(0, 200)]);
    console.log(`\n===== ${route} @${w} h1=${JSON.stringify(h1?.trim())} docOver=${docOver} inner=${inner} cerrs=${JSON.stringify(cerrs)} perrs=${JSON.stringify(perrs)}`);
    for (const b of boxes) console.log('  CTL ' + b);
    // cards/sections
    const cards = await page.locator('main h2:visible').evaluateAll((els) => els.map((el) => (el.textContent || '').trim().slice(0, 60))).catch(() => []);
    console.log('  H2s: ' + JSON.stringify(cards));
    await page.screenshot({ path: path.join(OUT, `probe-${route.replace(/[^a-z]+/gi, '-')}-${w}.png`).replace('--', '-'), fullPage: true });
  }
  await ctx.close();
  await browser.close();
}
console.log('DONE');
