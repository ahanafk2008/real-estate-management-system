// S-04 VERIFICATION (read-only): pagination normalization/clamping on the
// Settlements list + minimal S-01/S-02/S-03 regression smoke + mobile sweep.
// GET navigations only. No mutations, no confirms.
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';
import pg from 'pg';
import { BASE, PORTRAIT, OUT, desktopCtx, mobileCtx, cachedCookies, login, writeJson } from './lib.mjs';

// Durable log (direct appends; independent of any shell pipe).
const LOG = path.join(OUT, 's04-verify.out.txt');
fs.writeFileSync(LOG, '');
const log = (...a) => { const line = a.join(' '); console.log(line); fs.appendFileSync(LOG, line + '\n'); };

const MATRIX = [
  '/financial/settlements',
  '/financial/settlements?page=1',
  '/financial/settlements?page=2',
  '/financial/settlements?page=999999',
  '/financial/settlements?page=abc',
  '/financial/settlements?page=',
  '/financial/settlements?page=0',
  '/financial/settlements?page=-1',
  '/financial/settlements?page=1.9',
  '/financial/settlements?page=2.9',
  '/financial/settlements?status=active&page=999999',
  '/financial/settlements?status=cancelled',
  '/financial/settlements?status=cancelled&page=2',
  '/financial/settlements?status=cancelled&page=999999',
  '/financial/settlements?q=307',
  '/financial/settlements?q=307&page=999999',
  '/financial/settlements?q=zzz-no-match',
  '/financial/settlements?q=zzz-no-match&page=999999',
];

async function capture(page, url) {
  const consoleErrors = [];
  const bad = [];
  const onConsole = (m) => { if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 250)); };
  const onResponse = (r) => { if (r.status() >= 400) bad.push(`${r.status()} ${r.url().slice(0, 130)}`); };
  page.on('console', onConsole);
  page.on('response', onResponse);
  let status = null;
  try {
    const resp = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
    status = resp ? resp.status() : null;
    await page.waitForTimeout(1300);
  } catch (e) {
    status = `NAV-ERROR ${String(e.message).slice(0, 90)}`;
  }
  const data = await page.evaluate(() => {
    const t = (el) => (el ? el.textContent.trim().replace(/\s+/g, ' ') : null);
    const h1 = document.querySelector('main h1');
    return {
      h1: t(h1),
      subtitle: h1?.parentElement ? t(h1.parentElement.querySelector('p')) : null,
      desktopRows: document.querySelectorAll('main table tbody tr').length,
      mobileRows: Array.from(document.querySelectorAll('main ul > li')).filter((li) =>
        /BMR \d+/.test(li.textContent)).length,
      pager: t(document.querySelector('main nav')),
      emptyTitle: t(document.querySelector('main h2')),
      errorBoundary: /something went wrong|unexpected error|Application error/i.test(document.body.innerText),
    };
  });
  page.off('console', onConsole);
  page.off('response', onResponse);
  return { url, status, ...data, consoleErrors, badResponses: bad };
}

// S-01 smoke: a known ordinary (receipted) payment of BMR 307 must 404 on the
// settlement detail route. Read-only lookup.
async function ordinaryPayment307() {
  const client = new pg.Client({ host: '127.0.0.1', port: 54998, user: 'postgres', password: 'postgres', database: 'postgres' });
  await client.connect();
  const r = await client.query(
    `select p.id from public.payments p
       join public.bmr_accounts b on b.id = p.bmr_id
      where b.bmr_number = 307 and p.receipt_number is not null
      order by p.created_at desc limit 1`
  );
  await client.end();
  return r.rows[0]?.id ?? null;
}

async function authedPage(browser) {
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
  return { ctx, page, cookies };
}

async function main() {
  const browser = await chromium.launch();
  const out = { matrix: [], mobile: [] };
  const { page, cookies } = await authedPage(browser);

  // ---- Desktop pagination matrix ----
  for (const url of MATRIX) {
    const r = await capture(page, BASE + url);
    out.matrix.push(r);
    const total = r.subtitle ? parseInt(r.subtitle, 10) : NaN;
    // Contradictory empty state = subtitle claims rows exist but list is empty.
    const contradictory = Number.isFinite(total) && total > 0 && r.desktopRows === 0 && !r.errorBoundary
      && !/No matching/i.test(r.emptyTitle ?? '');
    const verdict = r.status === 200 && !r.errorBoundary && !contradictory && r.consoleErrors.length === 0 && r.badResponses.length === 0
      ? (r.desktopRows > 0 ? 'ROWS' : 'EMPTY-OK') : 'FAIL';
    r.verdict = verdict;
    log(
      `${url.replace('/financial/settlements', '') || '(plain)'} -> ${r.status} | sub=${JSON.stringify(r.subtitle)} | rows=${r.desktopRows}/${r.mobileRows} | pager=${JSON.stringify(r.pager)} | empty=${JSON.stringify(r.emptyTitle)} | ${verdict}${r.consoleErrors.length ? ` | console=${r.consoleErrors.join(' // ')}` : ''}${r.badResponses.length ? ` | bad=${r.badResponses.join(',')}` : ''}`
    );
  }

  // ---- S-03 smoke: malformed settlement UUID resolves via notFound() ----
  out.s03 = await capture(page, `${BASE}/financial/settlements/abc`);
  log(`S-03 /settlements/abc -> status=${out.s03.status} err=${out.s03.errorBoundary}`);

  // ---- S-01 smoke: ordinary payment of BMR 307 must be not-found ----
  const ordinaryId = await ordinaryPayment307();
  out.s01 = { ordinaryId };
  if (ordinaryId) {
    const r = await capture(page, `${BASE}/financial/settlements/${ordinaryId}`);
    out.s01.status = r.status;
    out.s01.notFound = r.status === 404;
    log(`S-01 ordinary payment ${ordinaryId} -> status=${r.status} err=${r.errorBoundary}`);
  } else {
    log('S-01: no receipted payment found for BMR 307');
  }

  // ---- S-02 smoke: an existing cancelled BMR 230 settlement detail ----
  await page.goto(`${BASE}/financial/settlements?status=cancelled`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1300);
  const cancelledHref = await page.evaluate(() => {
    const rows = Array.from(document.querySelectorAll('main table tbody tr'));
    const row = rows.find((tr) => /\bBMR 230\b/.test(tr.textContent)) ?? rows[0];
    const a = row?.querySelector('a[href*="/financial/settlements/"]');
    return a ? a.getAttribute('href') : null;
  });
  out.s02 = { href: cancelledHref };
  if (cancelledHref) {
    const r = await capture(page, BASE + cancelledHref);
    const detail = await page.evaluate(() => ({
      h1: document.querySelector('main h1')?.textContent.trim() ?? null,
      cancelledMarkers: (document.body.innerText.match(/.{0,40}[Cc]ancell?ed.{0,40}/g) || []).slice(0, 4),
    }));
    out.s02 = { ...out.s02, status: r.status, ...detail, errorBoundary: r.errorBoundary };
    log(`S-02 cancelled detail ${cancelledHref} -> status=${r.status} markers=${JSON.stringify(detail.cancelledMarkers)}`);
  }

  // ---- Mobile sweep: list intact, no overflow ----
  const MOBILE_URLS = [
    '/financial/settlements',
    '/financial/settlements?page=999999',
    '/financial/settlements?status=cancelled&page=999999',
  ];
  for (const [w, h] of PORTRAIT) {
    const ctx = await mobileCtx(browser, cookies, w, h);
    const mp = await ctx.newPage();
    for (const url of MOBILE_URLS) {
      const r = await capture(mp, BASE + url);
      const layout = await mp.evaluate(() => ({
        overflowX: document.documentElement.scrollWidth - window.innerWidth,
        brokenCards: Array.from(document.querySelectorAll('main ul > li')).filter((li) => li.getBoundingClientRect().width <= 0).length,
      }));
      const m = { w, h, url, status: r.status, mobileRows: r.mobileRows, emptyTitle: r.emptyTitle,
        errorBoundary: r.errorBoundary, consoleErrors: r.consoleErrors, badResponses: r.badResponses, ...layout };
      out.mobile.push(m);
      log(`MOBILE ${w}x${h} ${url.replace('/financial/settlements', '') || '(plain)'} -> ${r.status} rows=${r.mobileRows} overflowX=${layout.overflowX} empty=${JSON.stringify(r.emptyTitle)} err=${r.errorBoundary} console=${r.consoleErrors.length} bad=${r.badResponses.length}`);
    }
    await ctx.close();
  }

  writeJson('s04-verify.json', out);
  await browser.close();
  log('DONE');
}

main().catch((e) => { try { fs.appendFileSync(LOG, 'FATAL ' + (e?.stack ?? e) + '\n'); } catch {} console.error('FATAL', e); process.exit(1); });
