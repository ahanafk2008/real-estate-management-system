// S-05 VERIFICATION (read-only): direct ?bmr= access to the settlement create
// route must not present a reviewable settlement for an ineligible BMR, the
// true BMR status must be shown, and the ACTIVE flow must be unchanged.
// GET navigations only — the Confirm settlement button is never pressed.
// DB counts are compared before/after to prove no mutation.
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';
import pg from 'pg';
import { BASE, PORTRAIT, OUT, desktopCtx, mobileCtx, cachedCookies, login, writeJson, shot } from './lib.mjs';

const LOG = path.join(OUT, 's05-verify.out.txt');
fs.writeFileSync(LOG, '');
const log = (...a) => { const line = a.join(' '); console.log(line); fs.appendFileSync(LOG, line + '\n'); };

const BMR_307 = 'bef203ed-190c-46f3-a98c-752b4498d91f'; // COMPLETED audit fixture

const client = new pg.Client({ host: '127.0.0.1', port: 54998, user: 'postgres', password: 'postgres', database: 'postgres' });
const sql = (t, p) => client.query(t, p).then((r) => r.rows);
const counts = async () => (await sql(
  `select (select count(*)::int from public.payments) payments,
          (select count(*)::int from public.payment_allocations) allocs,
          (select count(*)::int from public.audit_logs) audits`))[0];

function pageFacts() {
  const txt = document.body.innerText.replace(/\s+/g, ' ');
  const review = Array.from(document.querySelectorAll('button')).find((b) => /Review settlement/.test(b.textContent));
  const m = /Total due\s*৳([\d,.]+)/.exec(txt);
  return {
    bodyText: txt.slice(0, 2500),
    errorBoundary: /something went wrong|unexpected error|Application error|couldn.t load/i.test(txt),
    reviewBtn: !!review,
    reviewDisabled: review ? review.disabled : null,
    unavailable: txt.includes('Settlement unavailable'),
    currentActive: txt.includes('Current ACTIVE'),
    hasForm: /payment date/i.test(txt) && /total due/i.test(txt),
    totalDue: m ? m[1] : null,
    bmrChip: (() => { const x = /BMR (\d+)/.exec(txt); return x ? x[1] : null; })(),
    dialogOpen: !!document.querySelector('.sheet-overlay'),
  };
}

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
    await page.waitForTimeout(1500);
  } catch (e) { status = `NAV-ERROR ${String(e.message).slice(0, 90)}`; }
  const facts = await page.evaluate(pageFacts);
  page.off('console', onConsole);
  page.off('response', onResponse);
  return { url, status, ...facts, consoleErrors, badResponses: bad };
}

async function main() {
  await client.connect();
  const b307 = (await sql(`select bmr_number, status from public.bmr_accounts where id = $1`, [BMR_307]))[0];
  const act = (await sql(
    `select l.bmr_id, l.bmr_number, l.bmr_status, l.remaining, c.full_name
       from public.v_bmr_ledger l join public.customers c on c.id = l.customer_id
      where l.bmr_status = 'ACTIVE' and l.remaining > 0 and l.bmr_id <> $1
      order by l.bmr_number limit 1`, [BMR_307]))[0];
  const can = (await sql(
    `select l.bmr_id, l.bmr_number, l.bmr_status, c.full_name
       from public.v_bmr_ledger l join public.customers c on c.id = l.customer_id
      where l.bmr_status = 'CANCELLED' order by l.bmr_number desc limit 1`))[0] ?? null;

  log(`DB: BMR 307 -> #${b307.bmr_number} status=${b307.status}`);
  log(`DB: ACTIVE candidate -> #${act.bmr_number} ${act.bmr_id} remaining=${act.remaining} customer=${act.full_name}`);
  log(`DB: CANCELLED candidate -> ${can ? `#${can.bmr_number} ${can.bmr_id} status=${can.bmr_status}` : 'NONE FOUND (not manufactured)'}`);

  const before = await counts();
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
  const out = { fixtures: { b307, act, can }, desktop: {}, dialog: {}, mobile: [], counts: null };
  // ---- ACTIVE BMR: normal, reviewable flow (unchanged) ---------------------
  const activeUrl = `${BASE}/financial/settlements/new?bmr=${act.bmr_id}`;
  const dActive = await capture(page, activeUrl);
  await shot(page, 's05-active-desktop.png', false);
  out.desktop.active = {
    ...dActive,
    totalDueMatches: Number(String(dActive.totalDue ?? '').replace(/,/g, '')) === Number(act.remaining),
    bmrChipMatches: dActive.bmrChip === String(act.bmr_number),
    customerShown: dActive.bodyText.includes(act.full_name),
  };
  log(`ACTIVE #${act.bmr_number} -> HTTP ${dActive.status} form=${dActive.hasForm} due=${dActive.totalDue} (db ${act.remaining}) match=${out.desktop.active.totalDueMatches} review=${dActive.reviewBtn} disabled=${dActive.reviewDisabled} err=${dActive.errorBoundary} console=${dActive.consoleErrors.length} bad=${dActive.badResponses.length}`);

  // Review dialog (opened, inspected, cancelled — Confirm is never pressed).
  let dialog = null;
  if (dActive.reviewBtn) {
    await page.getByRole('button', { name: /Review settlement/i }).click();
    await page.waitForTimeout(700);
    dialog = await page.evaluate(() => {
      const scope = document.querySelector('.sheet-overlay');
      const panel = document.querySelector('.sheet-overlay .sheet-panel');
      const r = panel?.getBoundingClientRect() ?? null;
      const norm = scope ? scope.innerText.replace(/\s+/g, ' ') : '';
      return {
        open: !!scope && scope.getAttribute('data-state') === 'open',
        text: norm.slice(0, 420),
        currentActive: norm.includes('Current ACTIVE'),
        confirmBtn: scope ? !!Array.from(scope.querySelectorAll('button')).find((b) => /Confirm settlement/.test(b.textContent)) : false,
        panelFits: r ? r.left >= 0 && r.right <= window.innerWidth + 0.5 : null,
      };
    });
    const cancel = page.locator('.sheet-overlay button', { hasText: /^Cancel$/ });
    if (await cancel.count()) await cancel.first().click();
    await page.waitForTimeout(400);
  }
  out.dialog.active = dialog;
  log(`ACTIVE dialog -> open=${dialog?.open} currentActive=${dialog?.currentActive} confirmBtn=${dialog?.confirmBtn} fits=${dialog?.panelFits}`);

  // ---- COMPLETED BMR 307: explicit unavailable state, no review flow -------
  const completedUrl = `${BASE}/financial/settlements/new?bmr=${BMR_307}`;
  const d307 = await capture(page, completedUrl);
  await shot(page, 's05-completed-307-desktop.png', false);
  const line307 = await page.evaluate(() => (document.body.innerText.match(/Settlement unavailable[\s\S]{0,220}/) || [null])[0]);
  out.desktop.completed307 = {
    ...d307,
    expectedStatus: b307.status,
    showsTrueStatus: d307.bodyText.includes('Completed'),
    unavailableLine: line307,
  };
  log(`COMPLETED #${b307.bmr_number} (${BMR_307}) -> HTTP ${d307.status} unavailable=${d307.unavailable} review=${d307.reviewBtn} form=${d307.hasForm} currentActive=${d307.currentActive} err=${d307.errorBoundary} console=${d307.consoleErrors.length} bad=${d307.badResponses.length}`);
  log(`   line: ${line307}`);

  // ---- CANCELLED BMR (if the seed has one): same guard ----------------------
  if (can) {
    const dCan = await capture(page, `${BASE}/financial/settlements/new?bmr=${can.bmr_id}`);
    out.desktop.cancelled = { ...dCan, expectedStatus: can.bmr_status, showsTrueStatus: dCan.bodyText.includes('Cancelled') };
    log(`CANCELLED #${can.bmr_number} -> HTTP ${dCan.status} unavailable=${dCan.unavailable} review=${dCan.reviewBtn} form=${dCan.hasForm} trueStatus=${out.desktop.cancelled.showsTrueStatus} err=${dCan.errorBoundary} console=${dCan.consoleErrors.length} bad=${dCan.badResponses.length}`);
  }
  // ---- Mobile smoke: ACTIVE form + dialog at 320; ineligible at 390 ---------
  for (const [w, h] of PORTRAIT) {
    const mctx = await mobileCtx(browser, cookies, w, h);
    const mp = await mctx.newPage();
    const m = await capture(mp, activeUrl);
    const layout = await mp.evaluate(() => {
      const btn = Array.from(document.querySelectorAll('button')).find((b) => /Review settlement/.test(b.textContent));
      if (btn) btn.scrollIntoView({ block: 'center' });
      const r = btn?.getBoundingClientRect() ?? null;
      return {
        overflowX: document.documentElement.scrollWidth - window.innerWidth,
        reviewVisible: !!btn && r.left >= 0 && r.right <= window.innerWidth + 0.5,
        dateField: !!document.querySelector('input[type="date"]'),
        methodTrigger: !!document.querySelector('[aria-haspopup="listbox"]'),
        notesField: !!document.querySelector('textarea'),
      };
    });
    let dlg = null;
    if (w === 320 && m.reviewBtn) {
      await mp.getByRole('button', { name: /Review settlement/i }).click();
      await mp.waitForTimeout(700);
      dlg = await mp.evaluate(() => {
        const panel = document.querySelector('.sheet-overlay .sheet-panel');
        const r = panel?.getBoundingClientRect() ?? null;
        const confirm = Array.from(document.querySelectorAll('.sheet-overlay button')).find((b) => /Confirm settlement/.test(b.textContent));
        return { open: !!panel, fits: r ? r.left >= 0 && r.right <= window.innerWidth + 0.5 : null, confirmBtn: !!confirm };
      });
      const cancel = mp.locator('.sheet-overlay button', { hasText: /^Cancel$/ });
      if (await cancel.count()) await cancel.first().click();
      await mp.waitForTimeout(400);
    }
    let ineligible = null;
    if (w === 390) {
      const dIn = await capture(mp, completedUrl);
      const l = await mp.evaluate(() => ({
        overflowX: document.documentElement.scrollWidth - window.innerWidth,
        unavailableLine: (document.body.innerText.match(/Settlement unavailable[\s\S]{0,200}/) || [null])[0],
      }));
      ineligible = { ...dIn, ...l };
    }
    out.mobile.push({ w, h, active: { status: m.status, ...layout, consoleErrors: m.consoleErrors, bad: m.badResponses }, dialog320: dlg, ineligible390: ineligible });
    log(`MOBILE ${w}x${h} active -> ${m.status} overflowX=${layout.overflowX} reviewVisible=${layout.reviewVisible} fields=${layout.dateField}/${layout.methodTrigger}/${layout.notesField} dialog=${dlg ? `open=${dlg.open} fits=${dlg.fits} confirm=${dlg.confirmBtn}` : '-'}`);
    if (ineligible) log(`MOBILE 390 completed307 -> ${ineligible.status} overflowX=${ineligible.overflowX} unavailable=${ineligible.unavailable} review=${ineligible.reviewBtn} err=${ineligible.errorBoundary}`);
    await mctx.close();
  }

  const after = await counts();
  out.counts = { before, after, mutated: JSON.stringify(before) !== JSON.stringify(after) };
  log(`COUNTS before=${JSON.stringify(before)} after=${JSON.stringify(after)} mutated=${out.counts.mutated}`);
  writeJson('s05-verify.json', out);
  await ctx.close();
  await browser.close();
  await client.end();
  log('DONE');
}
main().catch(async (e) => { try { fs.appendFileSync(LOG, 'FATAL ' + (e?.stack ?? e) + '\n'); } catch {} console.error('FATAL', e); process.exit(1); });
