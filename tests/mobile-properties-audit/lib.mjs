// Shared helpers for the Properties mobile forensic audit.
// AUDIT-ONLY: GET navigations, text entry into the app's own inputs, taps on
// existing controls, and dialog open/close. Nothing is written to the DB.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const ROOT = 'e:\\real-estate-management-system';
export const OUT = path.join(ROOT, 'tests', 'mobile-properties-audit');
export const SHOTS = path.join(OUT, 'shots');
export const SESSION = path.join(OUT, 'session');
export const BASE = 'http://localhost:3000';
export const EMAIL = 'admin@rems-dev.test';
export const PASSWORD = 'password123';

// Exact required viewport matrix
export const PORTRAIT = [[320,568],[320,640],[360,640],[360,720],[360,780],[360,800],[375,667],[375,812],[390,844],[393,852],[393,873],[400,800],[412,869],[412,915],[414,896],[428,926],[430,932],[480,854],[480,960],[540,960]];
export const LANDSCAPE = [[568,320],[640,360],[667,375],[812,375],[844,390],[852,393],[915,412],[932,430]];
export const ALL = PORTRAIT.concat(LANDSCAPE);
// Representative deep set (interaction + dialogs) + desktop regression sizes
export const DEEP = [[320,568],[360,640],[375,812],[390,844],[412,915],[430,932],[480,960],[540,960],[568,320],[640,360],[667,375],[812,375],[844,390],[852,393],[915,412],[932,430]];
export const DESKTOP = [[1280,720],[1920,1080]];

export const MOBILE_UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/153.0.0.0 Mobile Safari/537.36';

// Fixture ids discovered read-only from the local DB (tests/mobile-properties-audit/probe-data.mjs)
export const P_UNLINKED = '00000000-0000-4000-8000-de0000000112'; // DEMO-112, AVAILABLE, no BMR history
export const P_LINKED = '00000000-0000-0000-0000-000000000303'; // plot 104, has ACTIVE BMR link

// -------- TOTP for the seeded admin authenticator --------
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

/** Login once and return cookies (headed, visible browser). */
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
  return cookies;
}

export async function mobileCtx(browser, cookies, w, h) {
  const dpr = w <= 430 ? 3 : (w <= 540 ? 2.625 : 2);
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

export async function settle(page, expect, timeout = 30000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const ok = await page.evaluate((t) => {
      const h1 = document.querySelector('main h1');
      if (!h1) return false;
      if (t && !h1.textContent.includes(t)) return false;
      return document.body.innerText.trim().length > 0;
    }, expect || null).catch(() => false);
    if (ok) return true;
    await page.waitForTimeout(120);
  }
  return false;
}

export function writeJson(name, obj) {
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, name), JSON.stringify(obj, null, 1));
}

export function readJson(name, fallback) {
  try {
    return JSON.parse(fs.readFileSync(path.join(OUT, name), 'utf8'));
  } catch {
    return fallback;
  }
}

export async function shot(page, name, fullPage = false) {
  fs.mkdirSync(SHOTS, { recursive: true });
  const p = path.join(SHOTS, name);
  await page.screenshot({ path: p, fullPage });
  return path.basename(p);
}
