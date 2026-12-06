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
  buf.writeUInt32BE(Math.floor(c / 4294967296), 0);
  buf.writeUInt32BE(c % 4294967296, 4);
  const h = crypto.createHmac('sha1', key).update(buf).digest();
  const o = h[h.length - 1] & 15;
  return ((h.readUInt32BE(o) & 2147483647) % 1e6).toString().padStart(6, '0');
}
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 320, height: 844 }, isMobile: true, hasTouch: true });
const page = await ctx.newPage();
const secret = fs.readFileSync(path.join(ROOT, 'scripts', '_mfa_secret.txt'), 'utf8').trim();
await page.goto(BASE + '/login');
await page.fill('input[name="email"]', 'admin@rems-dev.test');
await page.fill('input[name="password"]', 'password123');
await page.click('button[type="submit"]');
await page.waitForURL(/mfa-challenge/, { timeout: 60000 });
await page.getByRole('textbox', { name: 'Verification code' }).fill(totp(secret));
await page.getByRole('button', { name: 'Verify' }).click();
await page.waitForURL(/\/dashboard/, { timeout: 60000 });
await page.goto(BASE + '/settings');
await page.waitForLoadState('domcontentloaded');
await page.locator('main h1').waitFor({ timeout: 15000 });
// how many dialogs exist at rest (bottom sheets / hidden)?
console.log('dialogs at rest:', await page.locator('[role="dialog"]').count());
console.log('visible at rest:', await page.locator('[role="dialog"]:visible').count());
// click promote
await page.locator('main button:visible', { hasText: 'Promote to ADMIN' }).first().click();
await page.waitForTimeout(800);
const all = await page.locator('[role="dialog"]').evaluateAll((els) => els.map((el) => {
  const r = el.getBoundingClientRect();
  const vis = getComputedStyle(el).display !== 'none' && r.width > 0;
  const title = (el.querySelector('h3')?.textContent || '').trim().slice(0, 60);
  return 'title=' + JSON.stringify(title) + ' vis=' + vis + ' w=' + Math.round(r.width) + ' h=' + Math.round(r.height) + ' cls=' + (el.className?.baseVal ?? el.className ?? '').toString().slice(0, 80);
}));
console.log('ALL DIALOGS after open:');
for (const a of all) console.log('  ' + a);
// which dialog holds the Promote title?
const promo = page.locator('[role="dialog"]', { hasText: 'Promote' });
console.log('promo-match count:', await promo.count());
// footer inside promo dialog
const foot = await promo.locator('button').evaluateAll((els) => els.map((el) => { const r = el.getBoundingClientRect(); return ((el.textContent || '').trim().slice(0, 30) + ' => ' + Math.round(r.width) + 'x' + Math.round(r.height)); }));
console.log('PROMO FOOTER:', JSON.stringify(foot));
await page.screenshot({ path: 'e:\\real-estate-management-system\\tests\\settings-mobile\\probe\\dlg-debug-320.png' });
await ctx.close();
await browser.close();
console.log('DONE4');
