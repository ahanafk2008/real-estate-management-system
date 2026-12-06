// Shared helpers for the Settlements forensic audit (AUDIT-ONLY).
// GET navigations, text entry into the app's own inputs, taps on existing
// controls only. No financial mutations, no confirms.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const ROOT = 'e:\\real-estate-management-system';
export const OUT = path.join(ROOT, 'tests', 'settlements-audit');
export const SHOTS = path.join(OUT, 'shots');
export const BASE = 'http://localhost:3000';
export const EMAIL = 'admin@rems-dev.test';
export const PASSWORD = 'password123';

export const PORTRAIT = [[320, 568], [360, 640], [375, 667], [390, 844], [414, 896]];
export const DESKTOP = [[1280, 720], [1536, 864]];
export const MOBILE_UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/153.0.0.0 Mobile Safari/537.36';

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

export function totp(secret) {
  const key = base32Decode(secret);
  const counter = Math.floor(Date.now() / 1000 / 30);
  const buf = Buffer.alloc(8);
  buf.writeUInt32BE(Math.floor(counter / 2 ** 32), 0);
  buf.writeUInt32BE(counter % 2 ** 32, 4);
  const h = crypto.createHmac('sha1', key).update(buf).digest();
  const o = h[h.length - 1] & 0x0f;
  return ((h.readUInt32BE(o) & 0x7fffffff) % 1e6).toString().padStart(6, '0');
}

/** Fresh MFA login (fallback when the cached session is stale). */
export async function login(browser) {
  const secret = fs.readFileSync(path.join(ROOT, 'scripts', '_mfa_secret.txt'), 'utf8').trim();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
  await page.getByRole('textbox', { name: 'Email' }).fill(EMAIL);
  await page.getByRole('textbox', { name: 'Password' }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL(/mfa-challenge/, { timeout: 60000 });
  await page.getByRole('textbox', { name: 'Verification code' }).fill(totp(secret));
  await page.getByRole('button', { name: 'Verify' }).click();
  await page.waitForURL(/dashboard/, { timeout: 60000 });
  const cookies = await ctx.cookies();
  await ctx.close();
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, '_cookies.json'), JSON.stringify(cookies, null, 1));
  return cookies;
}

export function cachedCookies() {
  for (const f of [
    path.join(OUT, '_cookies.json'),
    path.join(ROOT, 'tests', 'mobile-dev-charges-audit', '_cookies.json'),
  ]) {
    try {
      return JSON.parse(fs.readFileSync(f, 'utf8'));
    } catch {}
  }
  return null;
}

export async function mobileCtx(browser, cookies, w, h) {
  const dpr = w <= 430 ? 3 : 2;
  const ctx = await browser.newContext({
    viewport: { width: w, height: h },
    deviceScaleFactor: dpr,
    isMobile: true,
    hasTouch: true,
    userAgent: MOBILE_UA,
    locale: 'en-US',
  });
  await ctx.addCookies(cookies);
  return ctx;
}

export async function desktopCtx(browser, cookies, w, h) {
  const ctx = await browser.newContext({
    viewport: { width: w, height: h },
    deviceScaleFactor: 1,
    isMobile: false,
    hasTouch: false,
    locale: 'en-US',
  });
  await ctx.addCookies(cookies);
  return ctx;
}

export function writeJson(name, obj) {
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, name), JSON.stringify(obj, null, 1));
}

export async function shot(page, name, fullPage = false) {
  fs.mkdirSync(SHOTS, { recursive: true });
  const p = path.join(SHOTS, name);
  await page.screenshot({ path: p, fullPage });
  return path.basename(p);
}
