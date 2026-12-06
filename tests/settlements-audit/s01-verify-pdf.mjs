// S-01 PDF gate + not-found verification (read-only; the PDF action only reads).
// 1. Browser navigation status/text for false positives vs true settlements.
// 2. Settlement statement PDF via the real UI flow (true settlement, BMR 307).
// 3. The same server action invoked directly for true ids (must return a PDF)
//    and for false-positive ids (must return the NotFoundError message).
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';
import { BASE, OUT, desktopCtx, cachedCookies, login, writeJson, shot } from './lib.mjs';

const TRUE_ACTIVE = '77feecc7-edfb-4eb3-a39c-aec0025786ba'; // BMR 307
const TRUE_CANCELLED = '2385e0ac-a714-4f42-b5bc-fa87895c94e5'; // BMR 218 (cancelled)
const FALSE_POSITIVES = [
  ['e1642ada-5236-4b78-bd14-1358a6212e5a', 'BMR 307 receipted installment payment'],
  ['a6a62d7e-c426-40a1-b4dd-535eeefe11cd', 'BMR 218 receipted booking payment'],
  ['8bb81a06-8982-4355-9dd8-3060f076a6d8', 'BMR 243 receipt-less ordinary payment'],
];
const SECTIONS = ['settlement', 'financial', 'allocations', 'refunds', 'audit'];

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
  const out = { nav: {}, ui: {}, action: {} };

  // ---- 1. browser navigation: status + rendered text ---------------------
  for (const [id, note] of [[TRUE_ACTIVE, 'true active settlement'], [TRUE_CANCELLED, 'true cancelled settlement'], ...FALSE_POSITIVES]) {
    const resp = await page.goto(`${BASE}/financial/settlements/${id}`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1200);
    const text = await page.evaluate(() => document.body.innerText.replace(/\s+/g, ' '));
    out.nav[id.slice(0, 8)] = {
      note, status: resp ? resp.status() : null,
      notFoundText: /This page could not be found/i.test(text),
      settlementData: /Settlement payment|Settlement balance|Settlement state/i.test(text),
      textSnippet: text.slice(0, 150),
    };
    console.log(`${id.slice(0, 8)} ${note}: HTTP ${resp ? resp.status() : null} | not-found text=${out.nav[id.slice(0, 8)].notFoundText} | settlement data=${out.nav[id.slice(0, 8)].settlementData}`);
  }

  // ---- 2. UI download flow for the true settlement -----------------------
  fs.mkdirSync(OUT, { recursive: true });
  const downloadPromise = page.waitForEvent('download', { timeout: 90000 }).catch((e) => ({ error: e.message }));
  await page.goto(`${BASE}/financial/settlements/${TRUE_ACTIVE}`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(700);
  await page.getByRole('button', { name: /Generate PDF/i }).first().click();
  await page.waitForTimeout(700);
  await page.locator('.sheet-overlay button', { hasText: /^Generate \(/ }).click();
  const download = await downloadPromise;
  if (download && !download.error) {
    const target = path.join(OUT, `after-fix-statement-${TRUE_ACTIVE.slice(0, 8)}.pdf`);
    await download.saveAs(target);
    out.ui = { downloaded: true, suggestedFilename: download.suggestedFilename(), bytes: fs.statSync(target).size, pdfHeader: fs.readFileSync(target).subarray(0, 5).toString('latin1'), saved: path.basename(target) };
  } else {
    out.ui = { downloaded: false, ...(download || {}) };
  }
  console.log('UI download flow:', JSON.stringify(out.ui));
  await shot(page, 'after-fix-ui-download.png', false);

  // ---- 3. direct server-action calls (same gate the button uses) ---------
  const chunkCandidates = await page.evaluate(() => Array.from(document.querySelectorAll('script[src]')).map((s) => s.src));
  let actionChunk = null;
  for (const url of chunkCandidates) {
    const body = await ctx.request.get(url).then((r) => r.text()).catch(() => '');
    if (body.includes('settlementPdfAction')) { actionChunk = url; break; }
  }
  out.action.chunk = actionChunk;
  console.log('action module chunk:', actionChunk);

  const invoke = async (id) =>
    page.evaluate(async ({ chunkUrl, settlementPaymentId, sections }) => {
      try {
        const mod = await import(/* webpackIgnore: true */ chunkUrl);
        const fn = mod.settlementPdfAction;
        if (typeof fn !== 'function') return { error: `export missing (keys: ${Object.keys(mod).join(',')})` };
        const res = await fn({ settlementPaymentId, sections });
        return res && res.ok
          ? { ok: true, filename: res.data?.filename ?? null, base64Bytes: res.data?.base64?.length ?? 0 }
          : { ok: false, errorMessage: res?.error?.message ?? JSON.stringify(res) };
      } catch (e) {
        return { threw: String((e && e.message) || e) };
      }
    }, { chunkUrl: actionChunk || '', settlementPaymentId: id, sections: SECTIONS });

  if (actionChunk) {
    const ids = [[TRUE_ACTIVE, 'true active'], [TRUE_CANCELLED, 'true cancelled'], ...FALSE_POSITIVES.map(([i, n]) => [i, n])];
    for (const [id, label] of ids) {
      out.action[id.slice(0, 8)] = { label, ...(await invoke(id)) };
      console.log(`action ${id.slice(0, 8)} (${label}) →`, JSON.stringify(out.action[id.slice(0, 8)]));
    }
    const pdf = await page.evaluate(async ({ chunkUrl, settlementPaymentId, sections }) => {
      const mod = await import(/* webpackIgnore: true */ chunkUrl);
      const res = await mod.settlementPdfAction({ settlementPaymentId, sections });
      return res && res.ok ? res.data.base64 : null;
    }, { chunkUrl: actionChunk, settlementPaymentId: TRUE_ACTIVE, sections: SECTIONS });
    if (pdf) {
      const target = path.join(OUT, `after-fix-action-statement-${TRUE_ACTIVE.slice(0, 8)}.pdf`);
      fs.writeFileSync(target, Buffer.from(pdf, 'base64'));
      out.action.savedPdf = { file: path.basename(target), bytes: fs.statSync(target).size };
      console.log('action PDF saved:', JSON.stringify(out.action.savedPdf));
    }
  }

  writeJson('s01-verify-pdf.json', out);
  await ctx.close();
  await browser.close();
}
main().catch((e) => { console.error('ERR', e.message); process.exit(1); });
