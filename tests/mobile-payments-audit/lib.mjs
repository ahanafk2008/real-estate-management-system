// Shared helpers for the Payments mobile forensic audit.
// AUDIT-ONLY: GET navigations, text entry into the app's own inputs, taps on
// existing controls, dialog open/close. No financial writes, no confirms.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const ROOT = 'e:\\real-estate-management-system';
export const OUT = path.join(ROOT, 'tests', 'mobile-payments-audit');
export const SHOTS = path.join(OUT, 'shots');
export const SESSION = path.join(OUT, 'session');
export const LOGS = path.join(OUT, 'logs');
export const BASE = 'http://localhost:3000';
export const EMAIL = 'admin@rems-dev.test';
export const PASSWORD = 'password123';

// Exact required viewport matrix
export const PORTRAIT = [[320,568],[320,640],[360,640],[360,720],[360,780],[360,800],[375,667],[375,812],[390,844],[393,852],[393,873],[400,800],[412,869],[412,915],[414,896],[428,926],[430,932],[480,854],[480,960],[540,960]];
export const LANDSCAPE = [[568,320],[640,360],[667,375],[812,375],[844,390],[852,393],[915,412],[932,430]];
export const ALL = PORTRAIT.concat(LANDSCAPE);
export const DESKTOP = [[1280,720],[1280,800],[1536,864],[1920,1080]];

export const MOBILE_UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/153.0.0.0 Mobile Safari/537.36';

// Fixtures discovered read-only from local DB (probe-fixtures.mjs)
// BMR 100 = ACTIVE (editable payments live here)
export const PAY_ACTIVE = '52a46e1e-f892-4442-8725-812cbacc2b88'; // ACTIVE CASH, BMR 100 (ACTIVE)
export const PAY_ACTIVE_CHEQUE = '8519ff97-9340-4f7f-882e-ffb04e170029'; // ACTIVE CHEQUE, BMR 100 (ACTIVE) -> bounce enabled
export const PAY_ACTIVE_CHEQUE2 = '2fce2148-0fb8-436c-81b8-a7442d322019'; // ACTIVE CHEQUE DEMO-RCP-0005 (bounce path)
export const PAY_CANCELLED = '99ee66e6-1f80-4ea1-b102-f5c8e3fa4bea'; // CANCELLED DEMO-RCP-0026
export const PAY_BOUNCED = 'd78de7ae-0478-4af8-9390-d32e472e4849'; // BOUNCED DEMO-RCP-0010
export const PAY_REFUNDED = 'af00fa23-0207-40b1-a0a1-7139be511f5e'; // ACTIVE + ACTIVE refund
export const PAY_CLOSED_BMR = 'b9c06fa9-930b-412f-9148-901c246023b8'; // ACTIVE on CANCELLED BMR 101 (Finalized)
export const PAY_EDIT = '275c844c-1156-41a5-a6d3-da99bdd6e3a5'; // ACTIVE CASH BMR 100 -> edit form
export const BMR_ACTIVE = '0dedbafb-1a51-46bf-8de1-a3ef4af90ff2'; // BMR 100 ACTIVE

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
