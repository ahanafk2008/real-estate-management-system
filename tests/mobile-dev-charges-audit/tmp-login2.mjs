import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
const ROOT = 'e:\\real-estate-management-system';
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
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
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
console.log('COOKIES=' + JSON.stringify(cookies.map((x) => ({ name: x.name, len: (x.value || '').length })), null, 1));
console.log('URL=' + page.url());
const bmr = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests', 'mobile-dev-charges-audit', '_bmr.json'), 'utf8')).bmrId;
await page.goto(BASE + '/bmrs/' + bmr + '?tab=dev-charges', { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForTimeout(2500);
console.log('BMR-URL=' + page.url());
console.log('H1=' + ((await page.locator('main h1').first().textContent().catch(() => null)) || '').slice(0, 100));
console.log('MAINHEAD=' + (await page.evaluate(() => document.querySelector('main').innerText.slice(0, 300).replace(/\s+/g, ' ')).catch((e) => 'ERR:' + e)));
await ctx.close();
await browser.close();
