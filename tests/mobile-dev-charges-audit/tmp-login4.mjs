import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
const ROOT = 'e:\\real-estate-management-system';
const OUT = path.join(ROOT, 'tests', 'mobile-dev-charges-audit');
const BASE = 'http://localhost:3000';
function base32Decode(s) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const ch of s.replace(/=+$/, '').toUpperCase()) {
    const idx = alphabet.indexOf(ch);
    if (idx < 0) continue;
    bits += idx.toString(2).padStart(5, '0');
  }
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(bytes);
}
function totp(secret) {
  const key = base32Decode(secret);
  const counter = Math.floor(Date.now() / 1000 / 30);
  const buf = Buffer.alloc(8);
  buf.writeUInt32BE(Math.floor(counter / 2 ** 32), 0);
  buf.writeUInt32BE(counter % 2 ** 32, 4);
  const h = crypto.createHmac('sha1', key).update(buf).digest();
  const o = h[h.length - 1] & 0x0f;
  return ((h.readUInt32BE(o) & 0x7fffffff) % 1e6).toString().padStart(6, '0');
}
const secret = fs.readFileSync(path.join(ROOT, 'scripts', '_mfa_secret.txt'), 'utf8').trim();
const browser = await chromium.launch({ headless: true });
// Same UA/viewport family the audit sweeps use (Pixel 8 mobile emulation)
const ctx = await browser.newContext({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 3,
  isMobile: true,
  hasTouch: true,
  userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/153.0.0.0 Mobile Safari/537.36',
  locale: 'en-US',
});
const page = await ctx.newPage();
await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
await page.getByRole('textbox', { name: 'Email' }).fill('admin@rems-dev.test');
await page.getByRole('textbox', { name: 'Password' }).fill('password123');
await page.getByRole('button', { name: 'Sign in' }).click();
await page.waitForURL(/mfa-challenge/, { timeout: 60000 });
await page.getByRole('textbox', { name: 'Verification code' }).fill(totp(secret));
await page.getByRole('button', { name: 'Verify' }).click();
await page.waitForURL(/dashboard/, { timeout: 60000 });
await page.waitForTimeout(1500);
const cookies = await ctx.cookies();
fs.writeFileSync(path.join(OUT, '_cookies.json'), JSON.stringify(cookies));
const storage = await ctx.storageState();
fs.writeFileSync(path.join(OUT, '_state.json'), JSON.stringify(storage));
console.log('login-ok cookies=' + cookies.length + ' origins=' + storage.origins.length);
const bmr = JSON.parse(fs.readFileSync(path.join(OUT, '_bmr.json'), 'utf8')).bmrId;
await page.goto(BASE + '/bmrs/' + bmr + '?tab=dev-charges', { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForTimeout(2500);
console.log('BMR-URL=' + page.url());
console.log('H1=' + ((await page.locator('main h1').first().textContent().catch(() => null)) || 'NULL').slice(0, 100));
// Fresh context from saved cookies (the sweep pattern)
const ctx2 = await browser.newContext({
  viewport: { width: 320, height: 568 },
  deviceScaleFactor: 3,
  isMobile: true,
  hasTouch: true,
  userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/153.0.0.0 Mobile Safari/537.36',
  locale: 'en-US',
});
await ctx2.addCookies(cookies);
const p2 = await ctx2.newPage();
await p2.goto(BASE + '/bmrs/' + bmr + '?tab=dev-charges', { waitUntil: 'domcontentloaded', timeout: 60000 });
await p2.waitForTimeout(2500);
console.log('REUSE-URL=' + p2.url());
console.log('REUSE-H1=' + ((await p2.locator('main h1').first().textContent().catch(() => null)) || 'NULL').slice(0, 100));
await ctx.close();
await ctx2.close();
await browser.close();
