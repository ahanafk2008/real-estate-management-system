// S-03 LIVE VERIFICATION (read-only) — malformed UUID handling on the
// Settlements routes. GET navigations only; no form submissions, no mutations.
//
// Checks per route:
//   * rendered outcome (standard 404 page vs settlement page vs settlement form)
//   * NO network request carrying the malformed value into PostgREST
//   * no 22P02 / PGRST / ValidationError / uncaught exception in console
import { chromium } from '@playwright/test';
import { BASE, OUT, desktopCtx, cachedCookies, login, writeJson, shot } from './lib.mjs';

// Ids resolved read-only from the seeded DB (tests/settlements-audit/s03-ids.mjs)
// under the same S-01 identity rule the repository applies.
const TRUE_SETTLEMENT = 'c2420d2a-5fde-44f9-a5f6-05faaba966ec'; // BMR 216, ACTIVE settlement
const ORDINARY_SAME_BMR = '4f610b3c-e331-481b-80d0-a501aa0be882'; // receipted ordinary payment, same BMR
const BMR230_CANCELLED = 'b5a1e74a-c0bc-43a0-9d15-2ab03b514d95'; // BMR 230 cancelled settlement
const ACTIVE_BMR = 'a445b298-fa85-4e1b-8e1a-8c808bfe55a6'; // BMR 215, ACTIVE, remaining 175000
const VALID_NONEXISTENT = '00000000-0000-0000-0000-000000000000';

const CASES = [
  { id: 'detail-abc', url: '/financial/settlements/abc', malformed: 'abc', expect: 'notfound' },
  { id: 'detail-not-a-uuid', url: '/financial/settlements/not-a-uuid', malformed: 'not-a-uuid', expect: 'notfound' },
  { id: 'new-bmr-abc', url: '/financial/settlements/new?bmr=abc', malformed: 'abc', expect: 'notfound' },
  { id: 'new-bmr-not-a-uuid', url: '/financial/settlements/new?bmr=not-a-uuid', malformed: 'not-a-uuid', expect: 'notfound' },
  { id: 'detail-valid-nonexistent', url: `/financial/settlements/${VALID_NONEXISTENT}`, expect: 'notfound' },
  { id: 'detail-control-123e', url: '/financial/settlements/123e4567-e89b-12d3-a456-426614174000', expect: 'notfound' },
  { id: 'new-bmr-valid-nonexistent', url: `/financial/settlements/new?bmr=${VALID_NONEXISTENT}`, expect: 'notfound' },
  { id: 'new-bmr-real-active', url: `/financial/settlements/new?bmr=${ACTIVE_BMR}`, expect: 'form' },
  { id: 'detail-real-settlement', url: `/financial/settlements/${TRUE_SETTLEMENT}`, expect: 'settlement' },
  { id: 'detail-ordinary-same-bmr', url: `/financial/settlements/${ORDINARY_SAME_BMR}`, expect: 'notfound' },
  { id: 'detail-bmr230-cancelled', url: `/financial/settlements/${BMR230_CANCELLED}`, expect: 'cancelled' },
];

const BAD_CONSOLE = /22P02|PGRST\d*|ValidationError|uncaught|invalid input syntax|Unhandled Runtime Error/i;

async function main() {
  const browser = await chromium.launch();
  let cookies = cachedCookies();
  let ctx = await desktopCtx(browser, cookies, 1440, 900);
  let page = await ctx.newPage();
  await page.goto(`${BASE}/financial/settlements`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  if (/Sign in/i.test(await page.evaluate(() => document.body.innerText.slice(0, 200)))) {
    await ctx.close();
    cookies = await login(browser);
    ctx = await desktopCtx(browser, cookies, 1440, 900);
    page = await ctx.newPage();
  }

  const consoleHits = [];
  const pageErrors = [];
  page.on('console', (m) => {
    if (BAD_CONSOLE.test(m.text())) consoleHits.push({ type: m.type(), text: m.text().slice(0, 300) });
  });
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 300)));

  const out = { cases: [], consoleHits, pageErrors, problems: [] };

  for (const c of CASES) {
    const reqs = [];
    const onReq = (r) => reqs.push(r.url());
    page.on('request', onReq);
    const resp = await page.goto(BASE + c.url, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForTimeout(1600);
    const body = await page.evaluate(() => document.body.innerText.replace(/\s+/g, ' '));
    page.off('request', onReq);

    const row = {
      id: c.id,
      url: c.url,
      http: resp ? resp.status() : null,
      notFound: /This page could not be found/i.test(body),
      settlementDetail: /Settlement payment|Settlement balance|Settlement state|Generate PDF/i.test(body),
      cancelled: /\bCANCELLED\b/i.test(body),
      form: /Payment date|Settlement method/i.test(body),
      bmrIdentity: null,
      amount: null,
      errorMarkers: /invalid input syntax|22P02|BMR not found|Application error|digest/i.test(body),
    };
    if (c.expect === 'form') {
      row.bmrIdentity = /BMR 215 ·/.test(body);
      // en-BD formats 175000 as ৳1,75,000 (Indian grouping); accept either grouping.
      row.amount = body.includes('1,75,000') || body.includes('175,000');
      row.methodPicker = await page.evaluate(() => !!document.querySelector('[aria-label="Settlement method"]'));
    }
    if (c.expect === 'settlement' || c.expect === 'cancelled') {
      row.h1 = await page.evaluate(() => document.querySelector('main h1')?.textContent?.trim() ?? null);
    }

    // Network: no PostgREST request may carry the malformed value.
    const restReqs = reqs.filter((u) => /rest\/v1|supabase/i.test(u));
    row.malformedDbRequests = c.malformed
      ? restReqs.filter((u) => u.includes(`eq.${c.malformed}`) || decodeURIComponent(u).includes(c.malformed))
      : [];
    row.restRequestCount = restReqs.length;

    row.pass =
      row.malformedDbRequests.length === 0 &&
      !row.errorMarkers &&
      (c.expect === 'notfound'
        ? row.notFound && !row.settlementDetail && !row.form
        : c.expect === 'form'
          ? !row.notFound && row.form && row.bmrIdentity && row.amount && row.methodPicker
          : c.expect === 'settlement'
            ? !row.notFound && row.settlementDetail
            : c.expect === 'cancelled'
              ? !row.notFound && row.settlementDetail && row.cancelled
              : false);

    await shot(page, `s03-${c.id}.png`, false);
    out.cases.push(row);
    console.log(`${row.pass ? 'PASS' : 'FAIL'}  ${c.id}  http=${row.http} nf=${row.notFound} detail=${row.settlementDetail} form=${row.form} malformedDb=${row.malformedDbRequests.length} errMark=${row.errorMarkers}`);
    if (!row.pass) out.problems.push(c.id);
  }

  out.checks = {
    allRoutesBehave: out.cases.every((r) => r.pass),
    noMalformedDbRequests: out.cases.every((r) => r.malformedDbRequests.length === 0),
    no22P02OrPgrstConsole: consoleHits.length === 0,
    noPageErrors: pageErrors.length === 0,
  };
  writeJson('s03-verify.json', out);
  console.log('\n================ S-03 VERIFICATION SUMMARY ================');
  for (const [k, v] of Object.entries(out.checks)) console.log(`${v ? 'PASS' : 'FAIL'}  ${k}`);
  if (consoleHits.length) console.log('console hits:', JSON.stringify(consoleHits, null, 1));
  if (pageErrors.length) console.log('page errors:', JSON.stringify(pageErrors, null, 1));
  console.log('artifacts: tests/settlements-audit/s03-verify.json + shots/s03-*.png');

  await ctx.close();
  await browser.close();
}
main().catch((e) => { console.error('ERR', e.message); process.exit(1); });
