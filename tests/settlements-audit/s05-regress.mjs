// S-05 minimal S-01..S-04 regression smoke (read-only, GET only).
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';
import pg from 'pg';
import { BASE, OUT, desktopCtx, cachedCookies, login, writeJson } from './lib.mjs';

const LOG = path.join(OUT, 's05-regress.out.txt');
fs.writeFileSync(LOG, '');
const log = (...a) => { const line = a.join(' '); console.log(line); fs.appendFileSync(LOG, line + '\n'); };

const client = new pg.Client({ host: '127.0.0.1', port: 54998, user: 'postgres', password: 'postgres', database: 'postgres' });
const sql = (t, p) => client.query(t, p).then((r) => r.rows);

async function capture(page, url) {
  const consoleErrors = [];
  const bad = [];
  const onConsole = (m) => { if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 250)); };
  const onResponse = (r) => { if (r.status() >= 400) bad.push(`${r.status()} ${r.url().slice(0, 130)}`); };
  page.on('console', onConsole); page.on('response', onResponse);
  let status = null;
  try {
    const resp = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
    status = resp ? resp.status() : null;
    await page.waitForTimeout(1200);
  } catch (e) { status = `NAV-ERROR ${String(e.message).slice(0, 90)}`; }
  const facts = await page.evaluate(() => ({
    h1: document.querySelector('main h1')?.textContent.trim() ?? null,
    notFoundUi: (document.querySelector('main h1')?.textContent.trim() ?? '') === '404',
    errorBoundary: /something went wrong|unexpected error|Application error/i.test(document.body.innerText),
    desktopRows: document.querySelectorAll('main table tbody tr').length,
    pager: document.querySelector('main nav')?.textContent?.replace(/\s+/g, ' ').trim() ?? null,
    text999999: document.body.innerText.includes('999999'),
    cancelledMarkers: (document.body.innerText.match(/.{0,30}[Cc]ancell?ed.{0,30}/g) || []).slice(0, 3),
    bodyStart: document.body.innerText.replace(/\s+/g, ' ').slice(0, 160),
  }));
  page.off('console', onConsole); page.off('response', onResponse);
  return { url, status, ...facts, consoleErrors, badResponses: bad };
}

async function main() {
  await client.connect();
  const ordinary = (await sql(
    `select p.id from public.payments p join public.bmr_accounts b on b.id = p.bmr_id
      where b.bmr_number = 307 and p.receipt_number is not null
      order by p.created_at desc limit 1`))[0];
  const cancelled230 = (await sql(
    `select a.new_values->>'settlement_payment_id' as pid
       from public.audit_logs a join public.bmr_accounts b on b.id = a.entity_id
      where a.summary = 'settlement cancelled - BMR reopened' and b.bmr_number = 230
      order by a.created_at desc limit 1`))[0];
  const browser = await chromium.launch();
  let cookies = cachedCookies();
  let ctx = await desktopCtx(browser, cookies, 1440, 900);
  let page = await ctx.newPage();
  await page.goto(`${BASE}/financial/settlements`, { waitUntil: 'domcontentloaded' });
  if (/Sign in/i.test(await page.evaluate(() => document.body.innerText.slice(0, 200)))) {
    await ctx.close();
    cookies = await login(browser);
    ctx = await desktopCtx(browser, cookies, 1440, 900);
    page = await ctx.newPage();
  }
  const out = { s01: null, s02: null, s03: null, s04: null };
  // S-01: ordinary receipted payment of BMR 307 must never present settlement detail.
  out.s01 = { ordinaryPaymentId: ordinary?.id ?? null };
  if (ordinary) {
    const r = await capture(page, `${BASE}/financial/settlements/${ordinary.id}`);
    out.s01 = { ...out.s01, ...r, ok: r.notFoundUi && !r.errorBoundary };
    log(`S-01 ordinary payment ${ordinary.id} -> status=${r.status} notFoundUi=${r.notFoundUi} h1=${JSON.stringify(r.h1)} err=${r.errorBoundary} console=${r.consoleErrors.length} bad=${r.badResponses.length}`);
  } else log('S-01: no receipted payment for BMR 307 found');

  // S-02: BMR 230's cancelled settlement detail still shows its cancellation.
  out.s02 = { settlementPaymentId: cancelled230?.pid ?? null };
  if (cancelled230?.pid) {
    const r = await capture(page, `${BASE}/financial/settlements/${cancelled230.pid}`);
    out.s02 = { ...out.s02, status: r.status, h1: r.h1, markers: r.cancelledMarkers, errorBoundary: r.errorBoundary,
      ok: r.status === 200 && !r.errorBoundary && r.cancelledMarkers.length > 0 && !r.notFoundUi };
    log(`S-02 cancelled BMR 230 detail ${cancelled230.pid} -> ${r.status} h1=${JSON.stringify(r.h1)} markers=${JSON.stringify(r.cancelledMarkers)} err=${r.errorBoundary} console=${r.consoleErrors.length}`);
  } else log('S-02: no cancelled settlement payment for BMR 230');

  // S-03: malformed settlement id resolves via the normal not-found UI.
  // (App shell streams first, so the accepted signal is the not-found page,
  // exactly as the S-03 verification recorded: http 200 + notFound UI.)
  const r3 = await capture(page, `${BASE}/financial/settlements/abc`);
  out.s03 = { ...r3, ok: r3.notFoundUi && !r3.errorBoundary };
  log(`S-03 /financial/settlements/abc -> status=${r3.status} notFoundUi=${r3.notFoundUi} h1=${JSON.stringify(r3.h1)} err=${r3.errorBoundary} console=${r3.consoleErrors.length} bad=${r3.badResponses.length}`);

  // S-04: out-of-range page clamps to the current final page (no 416/PGRST).
  const r4 = await capture(page, `${BASE}/financial/settlements?page=999999`);
  out.s04 = { ...r4, ok: r4.status === 200 && !r4.errorBoundary && r4.desktopRows > 0 && !r4.text999999 && !r4.badResponses.some((b) => /416|PGRST/.test(b)) };
  log(`S-04 ?page=999999 -> ${r4.status} rows=${r4.desktopRows} shows999999=${r4.text999999} err=${r4.errorBoundary} bad=${JSON.stringify(r4.badResponses)}`);
  log(`S-04 ok=${out.s04.ok}`);

  writeJson('s05-regress.json', out);
  await ctx.close();
  await browser.close();
  await client.end();
  log('DONE');
}
main().catch(async (e) => { try { fs.appendFileSync(LOG, 'FATAL ' + (e?.stack ?? e) + '\n'); } catch {} console.error('FATAL', e); process.exit(1); });
