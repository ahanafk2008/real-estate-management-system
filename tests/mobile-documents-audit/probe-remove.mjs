// Remove-confirm dialog probe at 320/390 (admin, BMR with docs).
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
  const WITH = '22d670fd-c308-4f9c-ae6f-f97b0223c6b2';
  for (const w of [320, 390]) {
    const ctx = await browser.newContext({ viewport: { width: w, height: 844 }, isMobile: true, hasTouch: true });
    await ctx.addCookies(cookies);
    const page = await ctx.newPage();
    await page.goto(`${BASE}/bmrs/${WITH}?tab=documents`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('main h1', { timeout: 20000 });
    await page.waitForTimeout(600);
    // scroll card into view, click Remove (title-scoped: the Remove button inside tab-panel)
    const rm = page.locator('.tab-panel button:visible').filter({ hasText: /^Remove$/ }).first();
    console.log(`w=${w} rmCount=` + await rm.count());
    await rm.scrollIntoViewIfNeeded().catch(()=>{});
    await rm.click({ timeout: 10000 });
    await page.waitForTimeout(800);
    const r = await page.evaluate(() => {
      const vw = innerWidth, vh = innerHeight;
      const dlg = [...document.querySelectorAll('[role="dialog"]')].find((el) => el.getAttribute('data-state')==='open' && /Remove this document/i.test(el.textContent||''));
      if (!dlg) return { found: false, openCount: [...document.querySelectorAll('[role="dialog"]')].filter((el)=>el.getAttribute('data-state')==='open').length };
      const panel = dlg.querySelector('.sheet-panel');
      const rp = (el) => { const x = el.getBoundingClientRect(); return { l: Math.round(x.left), r: Math.round(x.right), w: Math.round(x.width), h: Math.round(x.height), t: Math.round(x.top), b: Math.round(x.bottom) }; };
      return { found: true, panel: rp(panel), inH: panel.getBoundingClientRect().left>=-1&&panel.getBoundingClientRect().right<=vw+1, inV: panel.getBoundingClientRect().top>=-1&&panel.getBoundingClientRect().bottom<=vh+1, overX: Math.max(0,panel.scrollWidth-panel.clientWidth), docOver: Math.max(0,document.documentElement.scrollWidth-document.documentElement.clientWidth), title: (dlg.querySelector('h3')?.textContent||'').slice(0,40) };
    });
    console.log(`w=${w} removeDlg=` + JSON.stringify(r));
    await page.screenshot({ path: path.join(OUT, `remove-${w}.png`) }).catch(()=>{});
    await page.keyboard.press('Escape').catch(()=>{});
    await page.waitForTimeout(400);
    console.log(`w=${w} escClosed=` + await page.evaluate(() => ![...document.querySelectorAll('[role="dialog"]')].some((el)=>el.getAttribute('data-state')==='open' && /Remove this document/i.test(el.textContent||''))));
    await ctx.close();
  }
} finally { await browser.close(); }
