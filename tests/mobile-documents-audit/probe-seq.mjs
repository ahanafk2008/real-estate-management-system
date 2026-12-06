// Replicate the admin dialog test sequence with state prints.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { chromium } from 'playwright';
const ROOT = 'e:\\real-estate-management-system';
const OUT = path.join(ROOT, 'tests', 'mobile-documents-audit');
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
const browser = await chromium.launch();
try {
  const secret = fs.readFileSync(path.join(ROOT, 'scripts', '_mfa_secret.txt'), 'utf8').trim();
  const ctx0 = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const p0 = await ctx0.newPage();
  await p0.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
  await p0.fill('input[name="email"]', 'admin@rems-dev.test');
  await p0.fill('input[name="password"]', 'password123');
  await p0.click('button[type="submit"]');
  await p0.waitForURL(/mfa-challenge/, { timeout: 60000 });
  await p0.getByRole('textbox', { name: 'Verification code' }).fill(totp(secret));
  await p0.getByRole('button', { name: 'Verify' }).click();
  await p0.waitForURL(/\/dashboard/, { timeout: 60000 });
  const cookies = await ctx0.cookies();
  await ctx0.close();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await ctx.addCookies(cookies);
  const page = await ctx.newPage();
  const state = async (tag) => {
    const s = await page.evaluate(() => ({
      dlg: !!document.querySelector('[role="dialog"][data-state="open"]'),
      lb: !!document.querySelector('[role="listbox"]'),
      focused: (document.activeElement?.textContent || document.activeElement?.tagName || '').slice(0, 30),
    }));
    console.log(tag + ' ' + JSON.stringify(s));
  };
  await page.goto(`${BASE}/bmrs/34cb76b8-a669-4f73-b002-288fe0d2cc4d?tab=documents`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('main h1', { timeout: 20000 });
  const addBtn = page.locator('main button:visible').filter({ hasText: /Add document/ }).first();
  await addBtn.scrollIntoViewIfNeeded();
  await addBtn.click({ timeout: 10000 });
  await page.locator('[role="dialog"]:has(h3:text("Add document"))').waitFor({ state: 'visible', timeout: 10000 });
  await state('opened');
  const dlg = page.locator('[role="dialog"]:has(h3:text("Add document"))');
  await dlg.getByRole('button', { name: /^Upload/ }).click({ timeout: 5000 });
  await page.waitForTimeout(300);
  await state('validated');
  await dlg.getByRole('button', { name: 'Document type' }).click({ timeout: 5000 });
  await page.locator('[role="listbox"]:visible').waitFor({ state: 'visible', timeout: 5000 });
  await state('listbox-open');
  await page.getByRole('option', { name: 'Booking form' }).click({ timeout: 5000 });
  await page.waitForTimeout(300);
  await state('selected');
  await dlg.getByRole('button', { name: 'Document type' }).click({ timeout: 5000 });
  await page.locator('[role="listbox"]:visible').waitFor({ state: 'visible', timeout: 5000 });
  await state('reopened');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
  await state('after-esc');
  await dlg.getByRole('button', { name: 'Document type' }).click({ timeout: 5000 });
  await page.locator('[role="listbox"]:visible').waitFor({ state: 'visible', timeout: 5000 });
  await state('reopened2');
  await page.mouse.click(5, 5);
  await page.waitForTimeout(500);
  await state('after-outside-click');
  const longName = 'a'.repeat(120) + '-audit-probe-long-filename-document.pdf';
  const tmpPath = path.join(OUT, longName);
  fs.writeFileSync(tmpPath, '%PDF-1.4 probe');
  console.log('tmp exists=' + fs.existsSync(tmpPath));
  await dlg.locator('input[type="file"]').setInputFiles(tmpPath, { timeout: 10000 });
  console.log('setInputFiles ok');
  await page.waitForTimeout(400);
  await state('after-longfile');
  fs.rmSync(tmpPath, { force: true });
  await ctx.close();
} finally { await browser.close(); }
