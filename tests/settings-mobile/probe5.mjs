import { chromium } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
const BASE = 'http://localhost:3000';
const ROOT = 'e:\\real-estate-management-system';
function b32(s) {
  const a = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const ch of s.replace(/=+$/, '').toUpperCase()) {
    const i = a.indexOf(ch); if (i < 0) continue;
    bits += i.toString(2).padStart(5, '0');
  }
  const b = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) b.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(b);
}
function totp(secret) {
  const key = b32(secret);
  const c = Math.floor(Date.now() / 1000 / 30);
  const buf = Buffer.alloc(8);
  buf.writeUInt32BE(0, 0); buf.writeUInt32BE(c, 4);
  const h = crypto.createHmac('sha1', key).update(buf).digest();
  const o = h[h.length - 1] & 15;
  return ((h.readUInt32BE(o) & 2147483647) % 1e6).toString().padStart(6, '0');
}
async function login(page, email, mfa) {
  await page.goto(BASE + '/login');
  await page.fill('input[name="email"]', email);
  await page.fill('input[name="password"]', 'password123');
  await page.click('button[type="submit"]');
  if (mfa) {
    await page.waitForURL(/mfa-challenge/, { timeout: 60000 });
    const secret = fs.readFileSync(path.join(ROOT, 'scripts', '_mfa_secret.txt'), 'utf8').trim();
    await page.getByRole('textbox', { name: 'Verification code' }).fill(totp(secret));
    await page.getByRole('button', { name: 'Verify' }).click();
  }
  await page.waitForURL(/\/dashboard/, { timeout: 60000 });
}
async function boxes(page, sel) {
  return page.locator(sel).evaluateAll((els) => els.map((el) => {
    const r = el.getBoundingClientRect();
    const t = (el.textContent || el.value || '').trim().slice(0, 44).replace(/\s+/g, ' ');
    return t + ' => ' + Math.round(r.width) + 'x' + Math.round(r.height);
  })).catch((e) => ['ERR ' + String(e).slice(0, 120)]);
}
const browser = await chromium.launch();
// STAFF full touch sweep @320
{
  const ctx = await browser.newContext({ viewport: { width: 320, height: 844 }, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  await login(page, 'staff@rems-dev.test', false);
  for (const r of ['/account', '/account?section=security', '/account?section=preferences', '/account?section=activity', '/settings/notifications']) {
    await page.goto(BASE + r);
    await page.waitForLoadState('domcontentloaded');
    await page.waitForTimeout(900);
    console.log('### ' + r);
    for (const c of await boxes(page, 'main a:visible, main button:visible, main input:visible, main textarea:visible')) console.log('  ' + c);
  }
  await ctx.close();
}
// ADMIN team + scoped dialog @320
{
  const ctx = await browser.newContext({ viewport: { width: 320, height: 844 }, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  await login(page, 'admin@rems-dev.test', true);
  await page.goto(BASE + '/account?section=team');
  await page.waitForLoadState('domcontentloaded');
  await page.waitForTimeout(900);
  console.log('### TEAM admin');
  for (const c of await boxes(page, 'main a:visible, main button:visible, main input:visible, main textarea:visible')) console.log('  ' + c);
  console.log('docOver:', await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth));
  // scoped dialog escape/outside/cancel
  await page.goto(BASE + '/settings');
  await page.waitForTimeout(900);
  const promo = page.locator('[role="dialog"]', { hasText: 'Promote' });
  await page.locator('main button:visible', { hasText: 'Promote to ADMIN' }).first().click();
  await promo.first().waitFor({ timeout: 8000 });
  console.log('promo visible:', await promo.count());
  await page.keyboard.press('Escape');
  await page.waitForTimeout(500);
  console.log('promo after Escape:', await promo.count());
  await page.locator('main button:visible', { hasText: 'Promote to ADMIN' }).first().click();
  await promo.first().waitFor({ timeout: 8000 });
  await page.mouse.click(5, 5);
  await page.waitForTimeout(500);
  console.log('promo after outside-click:', await promo.count());
  await page.locator('[role="dialog"] button', { hasText: 'Cancel' }).first().click();
  await page.waitForTimeout(500);
  console.log('promo after Cancel:', await promo.count());
  await ctx.close();
}
await browser.close();
console.log('DONE5');
