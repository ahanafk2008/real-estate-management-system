// S-01: invoke the real settlement-statement server action (the one the
// "Generate PDF" button uses) over HTTP for true settlements and for ordinary
// payments. True ids must return a PDF payload; ordinary payments must come
// back with the NotFoundError message and no PDF.
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';
import { BASE, OUT, desktopCtx, cachedCookies, login, writeJson } from './lib.mjs';

const ACTION_ID = '40d5006ee4138a2ec1072431119ffbe1173bc841c2'; // app/actions/pdf.ts -> settlementPdfAction
const SECTIONS = ['settlement', 'financial', 'allocations', 'refunds', 'audit'];
const TARGETS = [
  ['77feecc7-edfb-4eb3-a39c-aec0025786ba', 'true settlement, active (BMR 307)', true],
  ['168078c2-1911-4418-9a07-f0dd24da553f', 'true settlement, active (BMR 243)', true],
  ['2385e0ac-a714-4f42-b5bc-fa87895c94e5', 'true settlement, cancelled (BMR 218)', true],
  ['e1642ada-5236-4b78-bd14-1358a6212e5a', 'ordinary receipted payment (BMR 307) — pre-fix false positive', false],
  ['a6a62d7e-c426-40a1-b4dd-535eeefe11cd', 'ordinary receipted payment (BMR 218) — pre-fix false positive', false],
  ['8bb81a06-8982-4355-9dd8-3060f076a6d8', 'ordinary receipt-less payment outside the settlement tx (BMR 243)', false],
  ['4f610b3c-e331-481b-80d0-a501aa0be882', 'ordinary receipted payment (BMR 216)', false],
];

async function main() {
  const browser = await chromium.launch();
  let cookies = cachedCookies();
  let ctx = await desktopCtx(browser, cookies, 1440, 900);
  let page = await ctx.newPage();
  await page.goto(`${BASE}/financial/settlements`, { waitUntil: 'domcontentloaded' });
  if (/Sign in/i.test((await page.evaluate(() => document.body.innerText)).slice(0, 200))) {
    await ctx.close();
    cookies = await login(browser);
    ctx = await desktopCtx(browser, cookies, 1440, 900);
    page = await ctx.newPage();
  }
  const out = { actionId: ACTION_ID, results: {}, mismatches: [] };
  for (const [id, label, expectPdf] of TARGETS) {
    const r = await ctx.request.post(`${BASE}/financial/settlements/${id}`, {
      headers: { 'Next-Action': ACTION_ID, 'Content-Type': 'text/plain;charset=UTF-8' },
      data: JSON.stringify([{ settlementPaymentId: id, sections: SECTIONS }]),
      failOnStatusCode: false,
    });
    const text = await r.text();
    const notFoundMessage = /Settlement not found/.test(text);
    const filename = (text.match(/"filename":"([^"]+)"/) || [])[1] ?? null;
    const errorMessage = (text.match(/"message":"([^"]+)"/) || [])[1] ?? null;
    // Flight payload rows: "<id>:T<hexlen>,<text>" carry the base64 PDF text.
    const row = text.match(/(?:^|\n)\d+:T([0-9a-f]+),([A-Za-z0-9+/=]{500,})/);
    let payload = null;
    if (row) {
      const declared = parseInt(row[1], 16);
      payload = declared === row[2].length ? row[2] : row[2].slice(0, declared);
    }
    let savedPdfBytes = 0;
    let pdfHeader = null;
    if (payload) {
      const target = path.join(OUT, `after-fix-action-${id.slice(0, 8)}.pdf`);
      fs.writeFileSync(target, Buffer.from(payload, 'base64'));
      savedPdfBytes = fs.statSync(target).size;
      pdfHeader = fs.readFileSync(target).subarray(0, 5).toString('latin1');
    }
    const ok = !!payload && !!filename;
    out.results[id] = { label, http: r.status(), ok, filename, pdfHeader, notFoundMessage, errorMessage, responseBytes: text.length, savedPdfBytes, headline: text.replace(/\s+/g, ' ').slice(0, 120) };
    if (ok !== expectPdf) out.mismatches.push(`${id.slice(0, 8)} (${label}): expected pdf=${expectPdf} got pdf=${ok}`);
    console.log(`${id.slice(0, 8)} ${label}\n   HTTP ${r.status()} | pdf=${ok}${filename ? ` (${filename}, ${savedPdfBytes}B, ${pdfHeader})` : ''} | notFound=${notFoundMessage}${errorMessage ? ` ("${errorMessage}")` : ''} | response=${text.length}B`);
  }
  writeJson('s01-verify-action.json', out);
  console.log('mismatches:', out.mismatches.length, JSON.stringify(out.mismatches));
  await ctx.close();
  await browser.close();
}
main().catch((e) => { console.error('ERR', e.message); process.exit(1); });
