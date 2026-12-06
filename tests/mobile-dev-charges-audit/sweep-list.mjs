// Dev Charges list sweep across the 28-viewport mobile matrix + edge probes.
// READ-ONLY: GET navigations only. No dialog confirms, no writes.
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { BASE, ALL, login, mobileCtx, settle, shot, writeJson, readJson, OUT } from './lib.mjs';
import { measureFn } from './measure.mjs';
import { dcListFactsFn } from './probe.mjs';

const from = parseInt(process.argv[2] || '0', 10);
const to = parseInt(process.argv[3] || String(ALL.length), 10);
const HEADLESS = process.env.HEADLESS !== '0';
const COOKIE_FILE = path.join(OUT, '_cookies.json');
const browser = await chromium.launch({ headless: HEADLESS });
let cookies;
if (fs.existsSync(COOKIE_FILE)) cookies = JSON.parse(fs.readFileSync(COOKIE_FILE, 'utf8'));
else { cookies = await login(browser); fs.writeFileSync(COOKIE_FILE, JSON.stringify(cookies)); }

const results = readJson('sweep-list-results.json', { stage: 'list', base: {}, problems: [], ledgers: [], generatedAt: null });
results.problems = results.problems || [];
results.ledgers = results.ledgers || [];
const rerun = new Set();
for (let i = from; i < Math.min(to, ALL.length); i++) rerun.add(`${ALL[i][0]}x${ALL[i][1]}`);
results.problems = results.problems.filter((p) => !rerun.has(p.viewport));
results.ledgers = results.ledgers.filter((l) => !rerun.has(l.viewport));

function geoProbs(m, name) {
  const p = [];
  if (!m) return p;
  if (m.docOverflow > 1) p.push(`${name}:doc-overflow:${m.docOverflow}`);
  if (m.siteOverflow.length) p.push(`${name}:site-overflow:${JSON.stringify(m.siteOverflow.slice(0, 2))}`);
  if (m.offscreenControls.length) p.push(`${name}:offscreen:${JSON.stringify(m.offscreenControls.slice(0, 3))}`);
  if (m.clippedControls.length) p.push(`${name}:clipped:${JSON.stringify(m.clippedControls.slice(0, 2))}`);
  if (m.h1UnderHeader) p.push(`${name}:h1-under-header`);
  return p;
}

let ran = 0;
for (let i = from; i < Math.min(to, ALL.length); i++) {
  const [w, h] = ALL[i];
  const key = `${w}x${h}`;
  const ctx = await mobileCtx(browser, cookies, w, h);
  const page = await ctx.newPage();
  const led = { consoleErrs: [], pageErrs: [], bad: [] };
  page.on('console', (m) => { if (m.type() === 'error') led.consoleErrs.push(m.text().slice(0, 250)); });
  page.on('pageerror', (e) => led.pageErrs.push(String((e && e.message) || e).slice(0, 250)));
  page.on('response', (r) => { const s = r.status(); if (s >= 400) led.bad.push(`${s} ${r.request().method()} ${r.url().slice(0, 150)}`); });
  const rec = { viewport: key, orientation: h > w ? 'portrait' : 'landscape', problems: [] };
  const go = async (url) => {
    await page.goto(BASE + url, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await settle(page, 'Development Charges');
    await page.waitForTimeout(500);
  };
  try {
    await go('/financial/dev-charges');
    rec.base = { facts: await page.evaluate(dcListFactsFn), m: await page.evaluate(measureFn, { vw: w, vh: h }) };
    if (!/^Development Charges/.test(rec.base.facts.h1 || '')) rec.problems.push(`list:bad-h1:${(rec.base.facts.h1 || '').slice(0, 40)}`);
    if (!rec.base.facts.searchBox) rec.problems.push('list:search-missing');
    if (rec.base.facts.statusChips.length < 3) rec.problems.push(`list:status-chips=${rec.base.facts.statusChips.length}`);
    if (!rec.base.facts.payGroupVisible) rec.problems.push('list:pay-group-hidden-on-all (expected visible)');
    if (rec.base.facts.cards === 0 && rec.base.facts.desktopTable.rows === 0 && !rec.base.facts.emptyState) rec.problems.push('list:no-rows-no-empty');
    if (rec.base.facts.desktopTable.visible) rec.problems.push(`list:desktop-table-visible-on-mobile:rows=${rec.base.facts.desktopTable.rows}`);
    for (const p of geoProbs(rec.base.m, 'list')) rec.problems.push(p);
    rec.base.shot = await shot(page, `list-base-${key}.png`, false);

    await go('/financial/dev-charges?status=ACTIVE');
    rec.fa = { facts: await page.evaluate(dcListFactsFn), m: await page.evaluate(measureFn, { vw: w, vh: h }) };
    for (const p of geoProbs(rec.fa.m, 'f-active')) rec.problems.push(p);

    await go('/financial/dev-charges?status=CANCELLED');
    rec.fc = { facts: await page.evaluate(dcListFactsFn), m: await page.evaluate(measureFn, { vw: w, vh: h }) };
    if (rec.fc.facts.payGroupVisible) rec.problems.push('f-cancel:pay-group-visible (expected hidden)');
    for (const p of geoProbs(rec.fc.m, 'f-cancel')) rec.problems.push(p);
    rec.fc.shot = await shot(page, `filter-cancelled-${key}.png`, false);

    await go('/financial/dev-charges?paymentState=PAID');
    rec.fp = { facts: await page.evaluate(dcListFactsFn), m: await page.evaluate(measureFn, { vw: w, vh: h }) };
    for (const p of geoProbs(rec.fp.m, 'f-paid')) rec.problems.push(p);

    await go('/financial/dev-charges?paymentState=PARTIALLY_PAID');
    rec.fpp = { facts: await page.evaluate(dcListFactsFn), m: await page.evaluate(measureFn, { vw: w, vh: h }) };
    for (const p of geoProbs(rec.fpp.m, 'f-partial')) rec.problems.push(p);

    await go('/financial/dev-charges?paymentState=UNPAID');
    rec.fu = { facts: await page.evaluate(dcListFactsFn), m: await page.evaluate(measureFn, { vw: w, vh: h }) };
    for (const p of geoProbs(rec.fu.m, 'f-unpaid')) rec.problems.push(p);

    const bmrNum = (() => {
      const t = (rec.base.facts.cardSample && rec.base.facts.cardSample.text) || '';
      const m = t.match(/BMR\s+(\d+)/);
      return m ? m[1] : null;
    })();
    if (bmrNum) {
      await go(`/financial/dev-charges?q=${bmrNum}`);
      rec.hit = { facts: await page.evaluate(dcListFactsFn), m: await page.evaluate(measureFn, { vw: w, vh: h }), q: bmrNum };
      if (rec.hit.facts.cards === 0 && !rec.hit.facts.emptyState) rec.problems.push(`search:hit-no-cards:q=${bmrNum}`);
      for (const p of geoProbs(rec.hit.m, 'hit')) rec.problems.push(p);
      rec.hit.shot = await shot(page, `search-hit-${key}.png`, false);
    } else {
      rec.hit = { skipped: 'no-bmr-number-on-base-list' };
    }

    await go('/financial/dev-charges?q=zzz-no-such-charge-999');
    rec.miss = { facts: await page.evaluate(dcListFactsFn), m: await page.evaluate(measureFn, { vw: w, vh: h }) };
    if (!rec.miss.facts.emptyState) rec.problems.push('search:empty-missing');
    for (const p of geoProbs(rec.miss.m, 'miss')) rec.problems.push(p);
    rec.miss.shot = await shot(page, `search-miss-${key}.png`, false);

    await go('/financial/dev-charges?page=2');
    rec.p2 = { facts: await page.evaluate(dcListFactsFn), m: await page.evaluate(measureFn, { vw: w, vh: h }) };
    for (const p of geoProbs(rec.p2.m, 'p2')) rec.problems.push(p);
    rec.p2.shot = await shot(page, `page2-${key}.png`, false);

    await go('/financial/dev-charges?page=999999');
    rec.edgeHuge = { facts: await page.evaluate(dcListFactsFn), m: await page.evaluate(measureFn, { vw: w, vh: h }) };
    for (const p of geoProbs(rec.edgeHuge.m, 'edge-huge')) rec.problems.push(p);

    await go('/financial/dev-charges?page=abc');
    rec.edgeAlpha = { facts: await page.evaluate(dcListFactsFn) };

    await go('/financial/dev-charges?status=BOGUS');
    rec.edgeStatus = { facts: await page.evaluate(dcListFactsFn) };

    await go('/financial/dev-charges?paymentState=BOGUS');
    rec.edgePay = { facts: await page.evaluate(dcListFactsFn) };

    const ign = led.consoleErrs.filter((t) => !/React DevTools|HMR/i.test(t));
    rec.ledger = { ce: led.consoleErrs.length, pe: led.pageErrs.length, bad: led.bad.slice(0, 8) };
    if (ign.length) rec.problems.push(`ledger:console:${ign.slice(0, 2).join(' | ').slice(0, 200)}`);
    if (led.pageErrs.length) rec.problems.push(`ledger:pageerror:${led.pageErrs.slice(0, 2).join(' | ').slice(0, 200)}`);
    const unexp = led.bad.filter((u) => !/favicon\.ico/.test(u));
    if (unexp.length) rec.problems.push(`ledger:http:${unexp.slice(0, 3).join(' | ').slice(0, 260)}`);
  } catch (e) { rec.problems.push('error:' + String(e).split('\n')[0].slice(0, 220)); }
  await ctx.close();
  results.base[key] = rec;
  results.ledgers.push({ viewport: key, ce: rec.ledger ? rec.ledger.ce : -1, pe: rec.ledger ? rec.ledger.pe : -1, bad: (rec.ledger && rec.ledger.bad) || [] });
  if (rec.problems.length) results.problems.push({ viewport: key, orientation: rec.orientation, problems: rec.problems });
  ran++;
  results.generatedAt = new Date().toISOString();
  writeJson('sweep-list-results.json', results);
}
console.log(JSON.stringify({ chunk: [from, to], ran, stored: Object.keys(results.base).length, problems: results.problems.length }));
await browser.close();
