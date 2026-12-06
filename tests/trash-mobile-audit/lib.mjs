// Live Chromium probe for the global /trash mobile audit.
// AUDIT-ONLY: GET navigation, taps on existing controls, dialog open/close.
// No restore and no permanent delete is ever confirmed.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { chromium } from '@playwright/test';

export const ROOT = 'e:\\real-estate-management-system';
export const OUT = path.join(ROOT, 'tests', 'trash-mobile-audit');
export const SHOTS = path.join(OUT, 'shots');
fs.mkdirSync(SHOTS, { recursive: true });
export const BASE = 'http://localhost:3000';
export const EMAIL = 'admin@rems-dev.test';
export const PASSWORD = 'password123';
// Rendered model (probed live): main > div.page-enter > div.pb-16 > div.space-y-5
// > div.overflow-hidden > ul.divide-y (mobile cards, <lg) / div.hidden.overflow-x-auto (desktop table, ≥lg).
export const CARDS = 'main ul.divide-y > li';
export const CARD_KEBAB = `${CARDS} button[aria-label="Actions"]`;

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

export async function login(browser) {
  const secret = fs.readFileSync(path.join(ROOT, 'scripts', '_mfa_secret.txt'), 'utf8').trim();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
  await page.fill('input[name="email"]', EMAIL);
  await page.fill('input[name="password"]', PASSWORD);
  await page.click('button[type="submit"]');
  await page.waitForURL(/mfa-challenge/, { timeout: 60000 });
  await page.getByRole('textbox', { name: 'Verification code' }).fill(totp(secret));
  await page.getByRole('button', { name: 'Verify' }).click();
  await page.waitForURL(/dashboard/, { timeout: 60000 });
  const cookies = await ctx.cookies();
  await ctx.close();
  return cookies;
}

export async function withPage(browser, cookies, w, h, fn) {
  const ctx = await browser.newContext({
    viewport: { width: w, height: h },
    isMobile: w <= 440,
    hasTouch: w <= 440,
    deviceScaleFactor: 1,
  });
  await ctx.addCookies(cookies);
  const page = await ctx.newPage();
  const cerrs = [];
  const perrs = [];
  page.on('console', (m) => { if (m.type() === 'error') cerrs.push(m.text().slice(0, 300)); });
  page.on('pageerror', (e) => perrs.push(String(e?.message ?? e).slice(0, 300)));
  try {
    return await fn(page, cerrs, perrs);
  } finally {
    await ctx.close();
  }
}

export async function gotoTrash(page, qs = '') {
  await page.goto(`${BASE}/trash${qs}`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('main h1', { timeout: 30000 });
  await page.waitForFunction(
    () => {
      const body = document.querySelector('main');
      if (!body) return false;
      if (body.querySelector('table')) return true;
      if (body.querySelector('ul > li')) return true;
      if (/Trash is empty|No matching records|Could not load trash/.test(body.textContent || '')) return true;
      return false;
    },
    null,
    { timeout: 30000 }
  );
}

export async function summarize(page, w) {
  return page.evaluate((vw) => {
    const main = document.querySelector('main');
    const doc = document.documentElement;
    const overflowers = [];
    let worstInner = 0;
    if (main) {
      for (const el of main.querySelectorAll('*')) {
        const d = el.scrollWidth - el.clientWidth;
        if (d > 1) {
          worstInner = Math.max(worstInner, d);
          overflowers.push({
            tag: el.tagName.toLowerCase(),
            cls: (el.className || '').toString().slice(0, 90),
            d,
            text: (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 50),
          });
        }
      }
    }
    const table = main?.querySelector('table');
    const tableVisible = !!table && table.getClientRects().length > 0;
    const cards = [...(main?.querySelectorAll('ul > li') ?? [])].filter((el) => el.getClientRects().length > 0);
    const tableWrap = table?.parentElement ?? null;
    return {
      vw,
      docOverflow: Math.max(0, doc.scrollWidth - doc.clientWidth),
      innerOverflow: worstInner,
      overflowers: overflowers.slice(0, 12),
      docScrollH: doc.scrollHeight,
      innerH: window.innerHeight,
      tableVisible,
      tableW: table ? Math.round(table.getBoundingClientRect().width) : null,
      tableWrapW: tableWrap ? Math.round(tableWrap.getBoundingClientRect().width) : null,
      tableScrollOverflow: tableWrap ? Math.max(0, tableWrap.scrollWidth - tableWrap.clientWidth) : null,
      cardCount: cards.length,
      cardH: cards.length ? Math.round(cards[0].getBoundingClientRect().height) : null,
      emptyState: /Trash is empty|No matching records/.test(main?.textContent || ''),
      errorState: /Could not load trash/.test(main?.textContent || ''),
      cardTexts: cards.slice(0, 3).map((c) => (c.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 170)),
    };
  }, w);
}

export async function touch(page, selector, scope = 'main') {
  return page.evaluate(
    ([sel, sc]) => {
      const root = sc ? document.querySelector(sc) : document;
      const els = [...(root?.querySelectorAll(sel) ?? [])].filter((el) => el.getClientRects().length > 0);
      return els.map((el) => {
        const r = el.getBoundingClientRect();
        return {
          label: (el.getAttribute('aria-label') || el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 40),
          tag: el.tagName.toLowerCase(),
          w: Math.round(r.width),
          h: Math.round(r.height),
          x: Math.round(r.x),
          right: Math.round(r.right),
          top: Math.round(r.top),
          bottom: Math.round(r.bottom),
        };
      });
    },
    [selector, scope]
  );
}

export async function open() {
  return chromium.launch({ headless: true });
}

export { fs, path };