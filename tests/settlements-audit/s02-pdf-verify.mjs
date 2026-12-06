// S-02 PDF verification (read-only): generate each cancelled settlement's
// Statement through the normal user-facing Generate PDF flow and extract the
// "Settlement cancelled" value from the produced PDF.
// Usage: node s02-pdf-verify.mjs <pre|post>
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { chromium } from '@playwright/test';
import { BASE, OUT, desktopCtx, cachedCookies, login, writeJson } from './lib.mjs';

const TARGETS = [
  ['b5a1e74a-c0bc-43a0-9d15-2ab03b514d95', 'BMR230-old-1', 'own cancel 21 Sep 2026 16:52Z'],
  ['aa132c2d-2d8f-4223-b454-832ccd22e034', 'BMR230-old-2', 'own cancel 21 Sep 2026 16:53Z'],
  ['72e09f1a-c8bb-4843-8d34-6ba0e3a696d8', 'BMR230-old-3', 'own cancel 21 Sep 2026 16:55Z'],
  ['ad73ae24-b6c9-461d-8880-30b2cb576c4f', 'BMR230-new', 'own cancel 23 Sep 2026 08:09Z'],
  ['2385e0ac-a714-4f42-b5bc-fa87895c94e5', 'BMR218-only', 'own cancel 08 Sep 2026 16:38Z'],
];

function extractText(file) {
  const buf = fs.readFileSync(file);
  const latin = buf.toString('latin1');
  const parts = [];
  let idx = 0;
  while (true) {
    const s = latin.indexOf('stream', idx);
    if (s < 0) break;
    let start = s + 6;
    if (latin[start] === '\r') start++;
    if (latin[start] === '\n') start++;
    const e = latin.indexOf('endstream', start);
    if (e < 0) break;
    const chunk = buf.subarray(start, e);
    try { parts.push(zlib.inflateSync(chunk).toString('latin1')); } catch { parts.push(chunk.toString('latin1')); }
    idx = e + 9;
  }
  const all = parts.join('\n');
  const texts = [];
  const hex = (h) => Buffer.from(h.replace(/\s+/g, ''), 'hex').toString('latin1');
  const re = /<([0-9A-Fa-f\s]+)>\s*Tj/g;
  let m;
  while ((m = re.exec(all))) texts.push(hex(m[1]));
  return texts.join(' | ');
}

function near(text, needle) {
  const i = text.indexOf(needle);
  return i < 0 ? null : text.slice(i, i + 60);
}

async function main() {
  const tag = process.argv[2] || 'pre';
  const browser = await chromium.launch();
  let cookies = cachedCookies();
  let ctx = await desktopCtx(browser, cookies, 1440, 900);
  let page = await ctx.newPage();
  await page.goto(`${BASE}/financial/settlements?status=cancelled`, { waitUntil: 'domcontentloaded' });
  if (/Sign in/i.test((await page.evaluate(() => document.body.innerText)).slice(0, 300))) {
    await ctx.close();
    cookies = await login(browser);
    ctx = await desktopCtx(browser, cookies, 1440, 900);
    page = await ctx.newPage();
  }

  const out = { consoleErrors: [], badResponses: [] };
  page.on("console", (m) => {
    if (m.type() === "error") out.consoleErrors.push(m.text().slice(0, 300));
  });
  page.on("response", (r) => {
    if (r.status() >= 400) out.badResponses.push(`${r.status()} ${r.url().slice(0, 160)}`);
  });
  for (const [id, label, expected] of TARGETS) {
    const downloadPromise = page.waitForEvent('download', { timeout: 90000 }).catch((e) => ({ error: e.message }));
    await page.goto(`${BASE}/financial/settlements/${id}`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(900);
    const detailText = await page.evaluate(() => document.body.innerText.replace(/\s+/g, ' '));
    await page.getByRole('button', { name: /Generate PDF/i }).first().click();
    await page.waitForTimeout(900);
    await page.locator('.sheet-overlay button', { hasText: /^Generate \(/ }).click();
    const download = await downloadPromise;
    if (!download || download.error) {
      out[label] = { id, expected, downloaded: false, error: (download && download.error) || 'no download event' };
      console.log(`${label}: DOWNLOAD FAILED ${JSON.stringify(out[label].error)}`);
      continue;
    }
    const target = path.join(OUT, `s02-${tag}-${label}.pdf`);
    await download.saveAs(target);
    const text = extractText(target);
    out[label] = {
      id,
      expected,
      downloaded: true,
      bytes: fs.statSync(target).size,
      file: path.basename(target),
      detailDate: near(detailText, 'Settlement date'),
      pdfSettlementDate: near(text, 'Settlement date'),
      pdfCompleted: near(text, 'Settlement completed'),
      pdfCancelled: near(text, 'Settlement cancelled'),
    };
    console.log(`${label} (${id.slice(0, 8)}) file=${path.basename(target)} bytes=${out[label].bytes}`);
    console.log(`   expected      : ${expected}`);
    console.log(`   pdf completed : ${out[label].pdfCompleted}`);
    console.log(`   pdf cancelled : ${out[label].pdfCancelled}`);
  }
  writeJson(`s02-pdf-${tag}.json`, out);
  await ctx.close();
  await browser.close();
}
main().catch((e) => { console.error('ERR', e.message); process.exit(1); });
