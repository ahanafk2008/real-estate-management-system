import { chromium } from '@playwright/test';
const BASE = 'http://localhost:3000';
const LOG = [];
const log = (...a) => { const s = a.join(' '); LOG.push(s); console.log(s); };
async function login(page) {
  await page.goto(BASE + '/login');
  await page.fill('input[name="email"]', 'staff@rems-dev.test');
  await page.fill('input[name="password"]', 'password123');
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/dashboard/, { timeout: 60000 });
}
const box = (el) => el.evaluate((n) => {
  const r = n.getBoundingClientRect();
  return Math.round(r.width) + 'x' + Math.round(r.height) + ' @(' + Math.round(r.left) + ',' + Math.round(r.top) + ')';
});
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 320, height: 844 }, isMobile: true, hasTouch: true });
const page = await ctx.newPage();
await login(page);
// TIMEZONE trigger + dropdown
await page.goto(BASE + '/account?section=preferences');
await page.waitForTimeout(900);
const tz = page.locator('main button:visible', { hasText: 'System default' }).first();
log('TZ trigger box:', await box(tz));
await tz.click();
await page.waitForTimeout(500);
const lb = page.locator('[role="listbox"]:visible');
log('listbox count:', await lb.count());
if (await lb.count() > 0) {
  log('listbox box:', await lb.first().evaluate((n) => {
    const r = n.getBoundingClientRect();
    return 'x=' + Math.round(r.left) + ' y=' + Math.round(r.top) + ' w=' + Math.round(r.width) + ' h=' + Math.round(r.height) + ' iw=' + window.innerWidth + ' ih=' + window.innerHeight + ' scrollH=' + n.scrollHeight + ' clientH=' + n.clientHeight;
  }));
  const opts = await page.locator('[role="listbox"] [role="option"]:visible').count();
  log('option count:', opts);
  log('first opt box:', await box(page.locator('[role="listbox"] [role="option"]:visible').first()));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
  log('listbox after Escape:', await page.locator('[role="listbox"]:visible').count());
  await tz.click();
  await page.waitForTimeout(500);
  await page.mouse.click(310, 400);
  await page.waitForTimeout(400);
  log('listbox after outside-click:', await page.locator('[role="listbox"]:visible').count());
  await tz.click();
  await page.waitForTimeout(500);
  const dhaka = page.locator('[role="listbox"] [role="option"]:visible', { hasText: 'Dhaka' }).first();
  log('dhaka opt present:', await dhaka.count());
  if (await dhaka.count() > 0) { await dhaka.click(); await page.waitForTimeout(600); }
  log('trigger after select:', (await tz.textContent() || '').trim().slice(0, 60));
  await page.screenshot({ path: 'e:\\real-estate-management-system\\tests\\settings-mobile\\probe\\tz-320.png' });
}
// date radios
const radios = await page.locator('main input[type="radio"]:visible').evaluateAll((els) => els.map((el) => { const r = el.closest('label').getBoundingClientRect(); return ((el.value || '').slice(0, 20) + ' row => ' + Math.round(r.width) + 'x' + Math.round(r.height)); }));
log('DATE ROWS:', JSON.stringify(radios));
// segmented theme buttons
const seg = await page.locator('main div[role="group"] button:visible').evaluateAll((els) => els.map((el) => { const r = el.getBoundingClientRect(); return ((el.textContent || '').trim() + ' => ' + Math.round(r.width) + 'x' + Math.round(r.height)); }));
log('SEG:', JSON.stringify(seg));
await ctx.close();
await browser.close();
log('DONE6');
