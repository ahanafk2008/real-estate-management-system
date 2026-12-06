// Shared helpers for the Land Registration mobile UI audit.
// AUDIT-ONLY: GET navigations, taps on existing controls, dialog open/close.
// No creates, updates, uploads or financial writes.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const ROOT = 'e:\\real-estate-management-system';
export const OUT = path.join(ROOT, 'tests', 'land-registration-audit');
export const SHOTS = path.join(OUT, 'shots');
export const BASE = 'http://localhost:3000';
export const STAFF = { email: 'staff@rems-dev.test', password: 'password123' };
export const ADMIN = { email: 'admin@rems-dev.test', password: 'password123' };
export const MFA_SECRET_FILE = path.join(ROOT, 'scripts', '_mfa_secret.txt');

// Required viewport matrix from the task.
export const WIDTHS = [320, 360, 375, 390, 393, 402, 428, 430, 440];
export const TABLET = 768;
export const DESKTOP = 1280;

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

/** Login and return cookies. `admin` drives the MFA (Class B) account. */
export async function login(browser, admin = false) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  const creds = admin ? ADMIN : STAFF;
  await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
  await page.fill('input[name="email"]', creds.email);
  await page.fill('input[name="password"]', creds.password);
  await page.click('button[type="submit"]');
  if (admin) {
    const secret = fs.readFileSync(MFA_SECRET_FILE, 'utf8').trim();
    await page.waitForURL(/mfa-challenge/, { timeout: 60000 });
    await page.getByRole('textbox', { name: 'Verification code' }).fill(totp(secret));
    await page.getByRole('button', { name: 'Verify' }).click();
  }
  await page.waitForURL(/\/dashboard/, { timeout: 60000 });
  const cookies = await ctx.cookies();
  await ctx.close();
  return cookies;
}

export async function mobileCtx(browser, cookies, w, h = 844) {
  const ctx = await browser.newContext({
    viewport: { width: w, height: h },
    deviceScaleFactor: w <= 430 ? 3 : 2,
    isMobile: true,
    hasTouch: true,
    locale: 'en-US',
  });
  await ctx.addCookies(cookies);
  return ctx;
}

export async function desktopCtx(browser, cookies, w, h = 800) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, locale: 'en-US' });
  await ctx.addCookies(cookies);
  return ctx;
}

export function writeJson(name, obj) {
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, name), JSON.stringify(obj, null, 1));
}

export async function shot(page, name, fullPage = false) {
  fs.mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: path.join(SHOTS, name), fullPage });
  return name;
}
