// Targeted probe of the two BMRs that actually hold documents.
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
  const IDS = ['22d670fd-c308-4f9c-ae6f-f97b0223c6b2', '29e5aedf-a3df-422c-aeef-49aa60c287b1', '34cb76b8-a669-4f73-b002-288fe0d2cc4d'];
  for (const w of [320, 390]) {
    const ctx = await browser.newContext({ viewport: { width: w, height: 844 }, isMobile: true, hasTouch: true });
    await ctx.addCookies(cookies);
    for (const id of IDS) {
      const page = await ctx.newPage();
      await page.goto(`${BASE}/bmrs/${id}?tab=documents`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('main h1', { timeout: 20000 }).catch(()=>{});
      await page.waitForTimeout(600);
      const r = await page.evaluate(() => {
        const panel = document.querySelector('.tab-panel');
        const T = (el) => (el ? (el.textContent || '').replace(/\s+/g,' ').trim() : null);
        const vis = (el) => {
          if (!el) return false;
          const s = getComputedStyle(el);
          if (s.display === 'none' || s.visibility === 'hidden') return false;
          const r = el.getBoundingClientRect();
          return r.width > 0.5 && r.height > 0.5;
        };
        const R = (el) => { const r = el.getBoundingClientRect(); return { l: Math.round(r.left), r: Math.round(r.right), w: Math.round(r.width), h: Math.round(r.height), t: Math.round(r.top), b: Math.round(r.bottom) }; };
        const dlLinks = panel ? [...panel.querySelectorAll('a[href*="/api/documents/download"]')] : [];
        const grids = panel ? [...panel.querySelectorAll('.grid')] : [];
        return {
          panelText: T(panel).slice(0,400),
          dlCount: dlLinks.length,
          dls: dlLinks.map((a) => ({ text: T(a).slice(0,60), rect: R(a), visible: vis(a) })),
          grids: grids.map((g) => ({ cls: String(g.className).slice(0,120), n: g.children.length, rect: R(g) })),
          docCards: panel ? [...panel.querySelectorAll('.grid > div')].slice(0,3).map((d) => ({ rect: R(d), text: T(d).slice(0,200) })) : [],
          removes: panel ? [...panel.querySelectorAll('button')].filter((b) => /Remove/i.test(b.textContent||'')).map((b) => ({ text: T(b).slice(0,20), rect: R(b), visible: vis(b) })) : [],
          addBtn: (() => { const b = [...(document.querySelector('main')?.querySelectorAll('button')||[])].find((x) => /Add document/i.test(x.textContent||'')); return b ? { text: T(b).slice(0,30), rect: R(b), visible: vis(b) } : null; })(),
          docOverflow: Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth),
          vw: innerWidth,
        };
      });
      console.log(`w=${w} id=${id} dl=${r.dlCount} grids=${JSON.stringify(r.grids)} overflow=${r.docOverflow}`);
      console.log('  panel=' + r.panelText.slice(0,250));
      for (const d of r.dls) console.log('  dl rect=' + JSON.stringify(d));
      for (const b of r.removes) console.log('  rm rect=' + JSON.stringify(b));
      console.log('  add=' + JSON.stringify(r.addBtn));
      await page.screenshot({ path: path.join(OUT, `target-${id.slice(0,8)}-${w}.png`), fullPage: true }).catch(()=>{});
      await page.close();
    }
    await ctx.close();
  }
} finally { await browser.close(); }
