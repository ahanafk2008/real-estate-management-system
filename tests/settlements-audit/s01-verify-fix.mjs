// S-01 LIVE VERIFICATION (read-only) — settlement identity after the fix.
//
// Expectation (computed from the DB with the same rule the repository applies):
//   * a payment is a settlement payment only if it is receipt-less
//     (early_settlement cannot pass a receipt) AND it is the single
//     receipt-fingerprinted payment bound to a settlement-completion audit row
//     of its BMR (same bmr_id, same creation instant);
//   * every other payment of a settled BMR must NOT resolve: the settlement
//     route 404s, the settlement PDF gate rejects it and the payment page
//     shows no settlement cross-link.
import pg from 'pg';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';
import { BASE, OUT, desktopCtx, cachedCookies, login, writeJson, shot } from './lib.mjs';

const client = new pg.Client({
  host: '127.0.0.1', port: 54998, user: 'postgres', password: 'postgres', database: 'postgres',
});
const sql = (t, p) => client.query(t, p).then((r) => r.rows);

const EV = `select entity_id as bmr_id, created_at as ev_ts from public.audit_logs
  where entity_type='bmr_accounts' and action='STATUS_CHANGE' and summary='early settlement completed'`;

const FP_PROBES = [
  { id: 'e1642ada-5236-4b78-bd14-1358a6212e5a', note: 'BMR 307 — receipted installment payment (was the confirmed false positive)' },
  { id: 'a6a62d7e-c426-40a1-b4dd-535eeefe11cd', note: 'BMR 218 — receipted booking payment of a reopened BMR' },
  { id: '8bb81a06-8982-4355-9dd8-3060f076a6d8', note: 'BMR 243 — receipt-less ordinary payment created outside the settlement transaction' },
];

function markers(body) {
  return {
    notFound: /could not be found|404/i.test(body) && !/Settlement payment/.test(body),
    settlementH1: /<h1[^>]*>\s*Settlement\s*<\/h1>/i.test(body) || /Settlement payment/.test(body),
    signedOut: /Sign in/i.test(body.slice(0, 2000)),
  };
}

async function main() {
  await client.connect();

  // ---- 1. DB expectation -------------------------------------------------
  const pays = await sql(`
    with ev as (${EV})
    select p.id, b.bmr_number, p.status, (p.receipt_number is null) as no_receipt,
           p.receipt_number as receipt,
           exists(select 1 from ev e where e.bmr_id = p.bmr_id and e.ev_ts = p.created_at) as ts_match,
           (select count(*)::int from public.payments q2
             where q2.receipt_number is null and q2.bmr_id = p.bmr_id and q2.created_at = p.created_at) as candidates
      from public.payments p join public.bmr_accounts b on b.id = p.bmr_id
     where p.bmr_id in (select distinct bmr_id from ev)
     order by b.bmr_number, p.created_at`);

  const isSettlement = (p) => p.no_receipt === true && p.ts_match === true && p.candidates === 1;
  const targets = pays.map((p) => ({ ...p, expected: isSettlement(p) ? 'settlement' : 'ordinary' }));
  const expected = {
    active: targets.filter((p) => p.expected === 'settlement' && p.status === 'ACTIVE').map((p) => p.id).sort(),
    cancelled: targets.filter((p) => p.expected === 'settlement' && p.status === 'CANCELLED').map((p) => p.id).sort(),
    ordinary: targets.filter((p) => p.expected === 'ordinary').map((p) => p.id).sort(),
  };
  console.log(`DB expectation: ${targets.length} payments on settled BMRs — active settlements ${expected.active.length}, cancelled settlements ${expected.cancelled.length}, ordinary ${expected.ordinary.length}`);
  console.log('  active ids:', expected.active.map((i) => i.slice(0, 8)).join(','));
  console.log('  cancelled ids:', expected.cancelled.map((i) => i.slice(0, 8)).join(','));

  // ---- 2. session --------------------------------------------------------
  const browser = await chromium.launch();
  let cookies = cachedCookies();
  let ctx = await desktopCtx(browser, cookies, 1440, 900);
  let page = await ctx.newPage();
  let listResp = await page.goto(`${BASE}/financial/settlements`, { waitUntil: 'domcontentloaded' });
  let listBody = await page.content();
  if (/Sign in/i.test((await page.evaluate(() => document.body.innerText)).slice(0, 200))) {
    console.log('cached session stale — performing MFA login');
    await ctx.close();
    cookies = await login(browser);
    ctx = await desktopCtx(browser, cookies, 1440, 900);
    page = await ctx.newPage();
    listResp = await page.goto(`${BASE}/financial/settlements`, { waitUntil: 'domcontentloaded' });
    listBody = await page.content();
  }
  console.log('settlements list HTTP', listResp.status());
  const out = { db: { counts: { total: targets.length, active: expected.active.length, cancelled: expected.cancelled.length, ordinary: expected.ordinary.length } }, ids: expected, lists: {}, routes: [], paymentPages: [], pdf: {}, problems: [] };

  const readList = async (url) => {
    const r = await ctx.request.get(url, { failOnStatusCode: false });
    const body = await r.text();
    const hrefs = [...new Set((body.match(/\/financial\/settlements\/[0-9a-f-]{36}/gi) || []))].map((h) => h.split('/').pop()).sort();
    const bmrNumbers = [...new Set((body.replace(/<!-- -->/g, '').match(/BMR\s+(\d+)/g) || []))].map((s) => Number(s.replace(/\D+/g, ''))).sort((a, b) => a - b);
    return { status: r.status(), hrefs, bmrNumbers, body };
  };

  // ---- 3. list pages -----------------------------------------------------
  const activeList = await readList(`${BASE}/financial/settlements?page=1`);
  const cancelledList = await readList(`${BASE}/financial/settlements?status=cancelled`);
  out.lists.active = { status: activeList.status, hrefs: activeList.hrefs, bmrNumbers: activeList.bmrNumbers, subtitle: (activeList.body.match(/(\d+)\s+active settlement[s]?\s+·\s+completed/) || [])[0] ?? null };
  out.lists.cancelled = { status: cancelledList.status, hrefs: cancelledList.hrefs, bmrNumbers: cancelledList.bmrNumbers, subtitle: (cancelledList.body.match(/(\d+)\s+cancelled settlement[s]?/) || [])[0] ?? null };
  console.log(`active list  → HTTP ${activeList.status} | hrefs ${activeList.hrefs.length} | BMRs ${activeList.bmrNumbers.join(',')} | ${out.lists.active.subtitle}`);
  console.log(`cancel list  → HTTP ${cancelledList.status} | hrefs ${cancelledList.hrefs.length} | BMRs ${JSON.stringify(cancelledList.bmrNumbers)} | ${out.lists.cancelled.subtitle}`);
  const setEq = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
  if (!setEq(activeList.hrefs, expected.active)) out.problems.push(`active list hrefs differ from DB expectation: page=${JSON.stringify(activeList.hrefs)} db=${JSON.stringify(expected.active)}`);
  if (!setEq(cancelledList.hrefs, expected.cancelled)) out.problems.push(`cancelled list hrefs differ from DB expectation: page=${JSON.stringify(cancelledList.hrefs)} db=${JSON.stringify(expected.cancelled)}`);
  if (activeList.bmrNumbers.includes(218) || activeList.bmrNumbers.includes(230)) out.problems.push('reopened BMRs 218/230 must not appear in the active list');
  if (!cancelledList.bmrNumbers.includes(218) || !cancelledList.bmrNumbers.includes(230)) out.problems.push('cancelled list must contain BMR 218 and 230');

  // ---- 4. per-payment settlement route + payment page cross-link --------
  for (let i = 0; i < targets.length; i++) {
    const t = targets[i];
    const r = await ctx.request.get(`${BASE}/financial/settlements/${t.id}`, { failOnStatusCode: false });
    const body = await r.text();
    const m = markers(body);
    out.routes.push({ id: t.id, bmr: t.bmr_number, expected: t.expected, status: t.status, http: r.status(), settlementH1: m.settlementH1, notFound: m.notFound, signedOut: m.signedOut });
    // Next streams `notFound()` as a 200 document whose content is the not-found
    // page, so identity is decided by the rendered content, not the status code.
    const resolved = m.settlementH1 && !m.notFound;
    const rejected = m.notFound && !m.settlementH1;
    if (t.expected === 'settlement' && !resolved) out.problems.push(`true settlement ${t.id.slice(0, 8)} (BMR ${t.bmr_number}) did not resolve: HTTP ${r.status()} settlement=${m.settlementH1} notFound=${m.notFound}`);
    if (t.expected === 'ordinary' && !rejected) out.problems.push(`ordinary payment ${t.id.slice(0, 8)} (BMR ${t.bmr_number}) resolved as a settlement: HTTP ${r.status()} settlement=${m.settlementH1} notFound=${m.notFound}`);

    const pr = await ctx.request.get(`${BASE}/financial/payments/${t.id}`, { failOnStatusCode: false });
    const pbody = await pr.text();
    const hasLink = pbody.includes(`/financial/settlements/${t.id}`);
    const settlementRow = /<dt[^>]*>\s*Settlement\s*<\/dt>/i.test(pbody);
    out.paymentPages.push({ id: t.id, bmr: t.bmr_number, expected: t.expected, http: pr.status(), hasLink, settlementRow });
    if (t.expected === 'settlement' && !hasLink) out.problems.push(`true settlement payment ${t.id.slice(0, 8)} payment page missing View Settlement link`);
    if (t.expected === 'ordinary' && hasLink) out.problems.push(`ordinary payment ${t.id.slice(0, 8)} payment page still links to a settlement`);
    if (i % 10 === 9) console.log(`  probed ${i + 1}/${targets.length} payments…`);
  }
  console.log(`route probes: ${out.routes.filter((r) => r.settlementH1 && !r.notFound).length} rendered statements / ${out.routes.filter((r) => r.notFound && !r.settlementH1).length} not-found of ${out.routes.length} (both stream as HTTP 200 via the financial loading boundary)`);

  // ---- 5. false-positive probes (the pre-fix confirmed cases) -----------
  out.falsePositiveProbes = [];
  for (const fp of FP_PROBES) {
    const r = await ctx.request.get(`${BASE}/financial/settlements/${fp.id}`, { failOnStatusCode: false });
    const body = await r.text();
    const m = markers(body);
    const row = { ...fp, http: r.status(), notFound: m.notFound, settlementData: m.settlementH1 };
    await page.goto(`${BASE}/financial/settlements/${fp.id}`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(900);
    row.headline = await page.evaluate(() => document.body.innerText.replace(/\s+/g, ' ').slice(0, 140));
    row.notFoundText = await page.evaluate(() => /This page could not be found/i.test(document.body.innerText));
    await shot(page, `after-fix-fp-${fp.id.slice(0, 8)}.png`, false);
    await page.goto(`${BASE}/financial/payments/${fp.id}`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(900);
    row.paymentPage = await page.evaluate(() => ({
      viewSettlement: Array.from(document.querySelectorAll('main a')).some((a) => /View Settlement/.test(a.textContent)),
      settlementRow: Array.from(document.querySelectorAll('main dl > div')).some((d) => /Settlement/.test(d.querySelector('dt')?.textContent ?? '')),
      amount: Array.from(document.querySelectorAll('main dl > div')).find((d) => /^Amount/.test(d.querySelector('dt')?.textContent ?? ''))?.querySelector('dd')?.textContent.trim(),
    }));
    await shot(page, `after-fix-fp-${fp.id.slice(0, 8)}-payment.png`, true);
    out.falsePositiveProbes.push(row);
    console.log(`FP ${fp.id.slice(0, 8)} (${fp.note}): settlement page content → notFound=${m.notFound} settlementData=${m.settlementH1} | View Settlement=${row.paymentPage.viewSettlement} | Settlement row=${row.paymentPage.settlementRow}`);
    if (m.settlementH1 || !m.notFound || !row.notFoundText) out.problems.push(`FP ${fp.id.slice(0, 8)} still resolves to a settlement page: HTTP ${r.status()} settlement=${m.settlementH1} notFound=${m.notFound} notFoundText=${row.notFoundText}`);
    if (row.paymentPage.viewSettlement || row.paymentPage.settlementRow) out.problems.push(`FP ${fp.id.slice(0, 8)} payment page still exposes a settlement`);
  }

  // ---- 6. true settlements render + statement PDF; FPs have no PDF entry --
  const TRUE_ACTIVE = '77feecc7-edfb-4eb3-a39c-aec0025786ba'; // BMR 307 (was shadowed by a receipted FP pre-fix)
  const TRUE_CANCELLED = '2385e0ac-a714-4f42-b5bc-fa87895c94e5'; // BMR 218 (cancelled settlement)

  const readDetail = async (id) => {
    await page.goto(`${BASE}/financial/settlements/${id}`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1200);
    return page.evaluate(() => ({
      h1: document.querySelector('main h1')?.textContent.trim(),
      subtitle: document.querySelector('main h1')?.parentElement?.querySelector('p')?.textContent.replace(/\s+/g, ' ').trim(),
      dl: Object.fromEntries(Array.from(document.querySelectorAll('main dl > div')).map((d) => [d.querySelector('dt')?.textContent.trim(), d.querySelector('dd')?.textContent.trim().replace(/\s+/g, ' ')])),
      generatePdf: Array.from(document.querySelectorAll('button')).some((b) => /Generate PDF/i.test(b.textContent)),
      cancelledBadge: /Settlement cancelled|Cancelled/i.test(document.body.innerText),
    }));
  };

  out.pdf.active = { id: TRUE_ACTIVE, ...(await readDetail(TRUE_ACTIVE)) };
  await shot(page, 'after-fix-true-settlement-307.png', true);
  out.pdf.cancelled = { id: TRUE_CANCELLED, ...(await readDetail(TRUE_CANCELLED)) };
  await shot(page, 'after-fix-true-settlement-218-cancelled.png', true);
  console.log(`true settlement 77feecc7 → ${out.pdf.active.h1} | ${out.pdf.active.subtitle} | amount=${out.pdf.active.dl['Settlement payment']} | pdf=${out.pdf.active.generatePdf}`);
  console.log(`cancelled settlement 2385e0ac → ${out.pdf.cancelled.h1} | ${out.pdf.cancelled.subtitle} | amount=${out.pdf.cancelled.dl['Settlement payment']} | status=${out.pdf.cancelled.dl['Payment status']} | pdf=${out.pdf.cancelled.generatePdf}`);

  let pdfResult = { generated: false };
  try {
    // PdfSheet.run("download") downloads the PDF and closes the sheet on
    // success, so the download event — not the dialog state — is the verdict.
    const downloadPromise = page.waitForEvent('download', { timeout: 90000 }).catch((e) => ({ error: e.message }));
    await page.goto(`${BASE}/financial/settlements/${TRUE_ACTIVE}`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(800);
    await page.getByRole('button', { name: /Generate PDF/i }).first().click();
    await page.waitForTimeout(900);
    await page.locator('.sheet-overlay button', { hasText: /^Generate \(/ }).click();
    const download = await downloadPromise;
    if (download && !download.error) {
      const target = path.join(OUT, `after-fix-statement-${TRUE_ACTIVE.slice(0, 8)}.pdf`);
      await download.saveAs(target);
      pdfResult = { generated: true, suggestedFilename: download.suggestedFilename(), bytes: fs.statSync(target).size, pdfHeader: fs.readFileSync(target).subarray(0, 5).toString('latin1'), saved: path.basename(target) };
    } else {
      pdfResult = { generated: false, ...(download || {}) };
    }
  } catch (e) {
    pdfResult.error = e.message;
  }
  out.pdf.generate = pdfResult;
  await shot(page, 'after-fix-true-settlement-307-pdf.png', false);
  console.log(`PDF on true settlement 77feecc7 → ${JSON.stringify(pdfResult)}`);
  if (!pdfResult.generated) out.problems.push('PDF generation failed for the true settlement 77feecc7');

  out.pdf.fpButtons = {};
  for (const fp of FP_PROBES) {
    await page.goto(`${BASE}/financial/settlements/${fp.id}`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(700);
    out.pdf.fpButtons[fp.id.slice(0, 8)] = await page.evaluate(() => ({
      hasGeneratePdf: Array.from(document.querySelectorAll('button')).some((b) => /Generate PDF/i.test(b.textContent)),
      headline: document.body.innerText.replace(/\s+/g, ' ').slice(0, 90),
    }));
  }
  console.log('FP settlement pages → no Generate PDF:', JSON.stringify(out.pdf.fpButtons));
  if (Object.values(out.pdf.fpButtons).some((v) => v.hasGeneratePdf)) out.problems.push('a false-positive payment still exposes a settlement PDF button');

  // ---- 7. summary --------------------------------------------------------
  const routesOk = out.routes.every((r) => (r.expected === 'settlement' ? r.settlementH1 && !r.notFound : r.notFound && !r.settlementH1));
  const pagesOk = out.paymentPages.every((r) => (r.expected === 'settlement' ? r.hasLink : !r.hasLink && !r.settlementRow));
  out.checks = {
    activeListMatchesDb: setEq(activeList.hrefs, expected.active),
    cancelledListMatchesDb: setEq(cancelledList.hrefs, expected.cancelled),
    allRoutesCorrect: routesOk,
    allPaymentPagesCorrect: pagesOk,
    falsePositivesRejected: out.falsePositiveProbes.every((r) => r.notFound && !r.settlementData && r.notFoundText && !r.paymentPage.viewSettlement && !r.paymentPage.settlementRow),
    trueSettlementPdfGenerated: !!pdfResult.generated,
  };
  writeJson('s01-verify-fix.json', out);
  console.log('\n================ S-01 VERIFICATION SUMMARY ================');
  for (const [k, v] of Object.entries(out.checks)) console.log(`${v ? 'PASS' : 'FAIL'}  ${k}`);
  console.log(`problems: ${out.problems.length}`);
  for (const p of out.problems) console.log('  ✗', p);
  console.log('artifacts: tests/settlements-audit/s01-verify-fix.json + shots/after-fix-*.png');
  await ctx.close();
  await browser.close();
  await client.end();
}
main().catch(async (e) => { console.error('ERR', e.message); try { await client.end(); } catch {} process.exit(1); });
