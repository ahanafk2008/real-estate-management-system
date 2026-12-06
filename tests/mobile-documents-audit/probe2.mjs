// Quick corrected probe for BMR documents — find real doc counts.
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

  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await ctx.addCookies(cookies);
  const page = await ctx.newPage();
  // get BMR ids from /bmrs (unique)
  await page.goto(BASE + '/bmrs', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('main h1', { timeout: 20000 }).catch(()=>{});
  await page.waitForTimeout(800);
  const ids = await page.evaluate(() => [...new Set([...document.querySelectorAll('main a')].map((a) => a.getAttribute('href')).filter((h) => /^\/bmrs\/[0-9a-f-]{36}$/.test(h || '')).map((h) => h.split('/').pop()))]);
  console.log('BMRS=' + ids.length);
  const out = [];
  for (const id of ids.slice(0, 40)) {
    await page.goto(`${BASE}/bmrs/${id}?tab=documents`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('main h1', { timeout: 20000 }).catch(()=>{});
    await page.waitForTimeout(400);
    const r = await page.evaluate(() => {
      const main = document.querySelector('main');
      const panel = document.querySelector('.tab-panel');
      const t = (el) => (el ? (el.textContent || '').replace(/\s+/g,' ').trim().slice(0,300) : null);
      const dlLinks = panel ? panel.querySelectorAll('a[href*="/api/documents/download"]') : [];
      const docCards = panel ? [...panel.querySelectorAll('.grid > div')] : [];
      // find the documents grid specifically (has p-4 / sm:p-5 + gap-3)
      const grids = panel ? [...panel.querySelectorAll('.grid')] : [];
      const gridInfo = grids.map((g) => ({ cls: String(g.className).slice(0,120), n: g.children.length }));
      return {
        panelText: t(panel),
        dlCount: dlLinks.length,
        docCardCount: docCards.length,
        grids: gridInfo,
        empty: panel ? /No documents uploaded/i.test(panel.textContent || '') : false,
        headerCount: panel ? (panel.textContent.match(/Versioned BMR documents/) ? true : false) : false,
      };
    });
    out.push({ id, ...r });
    if (r.dlCount > 0) console.log('DOCS id=' + id + ' dl=' + r.dlCount + ' cards=' + r.docCardCount + ' empty=' + r.empty + ' | ' + r.panelText.slice(0,150));
  }
  const withDocs = out.filter((x) => x.dlCount > 0);
  const emptyOnes = out.filter((x) => x.empty && x.dlCount === 0);
  console.log('WITH_DOCS=' + withDocs.length + ' EMPTY=' + emptyOnes.length);
  console.log(JSON.stringify(withDocs.slice(0,5), null, 1));
  console.log(JSON.stringify(emptyOnes.slice(0,3), null, 1));
  fs.writeFileSync(path.join(OUT, 'probe-doc-counts2.json'), JSON.stringify(out, null, 1));
  await ctx.close();
} finally { await browser.close(); }
