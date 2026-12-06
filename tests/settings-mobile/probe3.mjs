import { chromium } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
const BASE = 'http://localhost:3000';
const ROOT = 'e:\\real-estate-management-system';
const OUT = 'e:\\real-estate-management-system\\tests\\settings-mobile\\probe';
fs.mkdirSync(OUT, { recursive: true });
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
async function adminLogin(page) {
  const secret = fs.readFileSync(path.join(ROOT, 'scripts', '_mfa_secret.txt'), 'utf8').trim();
  await page.goto(BASE + '/login');
  await page.fill('input[name="email"]', 'admin@rems-dev.test');
  await page.fill('input[name="password"]', 'password123');
  await page.click('button[type="submit"]');
  await page.waitForURL(/mfa-challenge/, { timeout: 60000 });
  await page.getByRole('textbox', { name: 'Verification code' }).fill(totp(secret));
  await page.getByRole('button', { name: 'Verify' }).click();
  await page.waitForURL(/\/dashboard/, { timeout: 60000 });
}
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 320, height: 844 }, isMobile: true, hasTouch: true });
const page = await ctx.newPage();
const cerrs = []; const perrs = [];
page.on('console', (m) => { if (m.type() === 'error') cerrs.push(m.text().slice(0, 200)); });
page.on('pageerror', (e) => perrs.push(String(e?.message ?? e).slice(0, 200)));
await adminLogin(page);
await page.goto(BASE + '/settings');
await page.waitForLoadState('domcontentloaded');
await page.locator('main h1').waitFor({ timeout: 15000 });
const h2s = await page.locator('main h2:visible').evaluateAll((els) => els.map((el) => (el.textContent || '').trim().slice(0, 60)));
console.log('ADMIN H2s @320:', JSON.stringify(h2s));
const ctl = await page.locator('main a:visible, main button:visible').evaluateAll((els) => els.map((el) => { const r = el.getBoundingClientRect(); return ((el.textContent || '').trim().slice(0, 42).replace(/\s+/g, ' ') + ' => ' + Math.round(r.width) + 'x' + Math.round(r.height)); }));
console.log('ADMIN CTLS @320:');
for (const c of ctl) console.log('  ' + c);
await page.screenshot({ path: path.join(OUT, 'admin-settings-320.png'), fullPage: true });
const promoteBtn = page.locator('main button:visible', { hasText: 'Promote to ADMIN' }).first();
console.log('promote count:', await promoteBtn.count());
if (await promoteBtn.count() > 0) {
  console.log('PROMOTE box:', await promoteBtn.evaluate((n) => { const r = n.getBoundingClientRect(); return Math.round(r.width) + 'x' + Math.round(r.height); }));
  await promoteBtn.click();
  await page.waitForTimeout(700);
  const dlg = page.locator('[role="dialog"]:visible');
  console.log('DIALOG count:', await dlg.count());
  if (await dlg.count() > 0) {
    console.log('DIALOG box:', await dlg.first().evaluate((n) => { const r = n.getBoundingClientRect(); return 'x=' + Math.round(r.left) + ' w=' + Math.round(r.width) + ' h=' + Math.round(r.height) + ' innerW=' + window.innerWidth; }));
    const dc = await page.locator('[role="dialog"]:visible button:visible').evaluateAll((els) => els.map((el) => { const r = el.getBoundingClientRect(); return ((el.textContent || '').trim().slice(0, 28) + ' => ' + Math.round(r.width) + 'x' + Math.round(r.height)); }));
    console.log('DIALOG CTLS:', JSON.stringify(dc));
    await page.screenshot({ path: path.join(OUT, 'admin-promote-dialog-320.png') });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(400);
    console.log('after Escape:', await page.locator('[role="dialog"]:visible').count());
    await promoteBtn.click();
    await page.waitForTimeout(700);
    await page.mouse.click(5, 5);
    await page.waitForTimeout(400);
    console.log('after outside-click:', await page.locator('[role="dialog"]:visible').count());
    const cb = page.locator('[role="dialog"]:visible button', { hasText: 'Cancel' }).first();
    if (await cb.count() > 0) { await cb.click(); await page.waitForTimeout(300); }
    console.log('after Cancel:', await page.locator('[role="dialog"]:visible').count());
  }
} else {
  console.log('NO promotable staff; promo card present:', await page.locator('main :text("User promotion")').count());
}
await ctx.close();
await browser.close();
console.log('DONE3');
