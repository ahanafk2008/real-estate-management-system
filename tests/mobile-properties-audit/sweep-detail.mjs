// Properties DETAIL sweep — 28 exact viewports, headed mobile Chromium.
// Surfaces: detail (unlinked fixture), detail (BMR-linked fixture), edit dialog
// (open/measure/close, no save), remove dialog (open/measure/close, no confirm).
// Read-only: no saves, no confirmations, no PDF generation.
// usage: node sweep-detail.mjs <fromIdx> <toIdxExclusive>
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { BASE, ALL, P_UNLINKED, P_LINKED, login, mobileCtx, settle, shot, writeJson, readJson, OUT } from './lib.mjs';
import { measureFn } from './measure.mjs';
import { detailFactsFn, dialogFactsFn } from './probe.mjs';

const from = parseInt(process.argv[2] || '0', 10);
const to = parseInt(process.argv[3] || String(ALL.length), 10);
const COOKIE_FILE = path.join(OUT, '_cookies.json');

const browser = await chromium.launch({ headless: false });
let cookies;
if (fs.existsSync(COOKIE_FILE)) cookies = JSON.parse(fs.readFileSync(COOKIE_FILE, 'utf8'));
else { cookies = await login(browser); fs.writeFileSync(COOKIE_FILE, JSON.stringify(cookies)); }

const results = readJson('sweep-detail-results.json', { stage: 'detail', base: {}, problems: [], generatedAt: null });
results.problems = results.problems || [];
const rerunKeys = new Set();
for (let i = from; i < Math.min(to, ALL.length); i++) rerunKeys.add(`${ALL[i][0]}x${ALL[i][1]}`);
results.problems = results.problems.filter((p) => !rerunKeys.has(p.viewport));

function detailProblems(f, m, name) {
  const p = [];
  if (m.docOverflow > 1) p.push(`${name}:doc-overflow:${m.docOverflow}`);
  if (m.siteOverflow.length) p.push(`${name}:site-overflow:${JSON.stringify(m.siteOverflow.slice(0, 3))}`);
  if (m.offscreenControls.length) p.push(`${name}:offscreen-controls:${JSON.stringify(m.offscreenControls.slice(0, 4))}`);
  if (m.clippedControls.length) p.push(`${name}:clipped-controls:${JSON.stringify(m.clippedControls.slice(0, 3))}`);
  if (m.h1UnderHeader) p.push(`${name}:h1-under-header`);
  if (f.header && f.h1Rect && f.h1Rect.t < f.header.b) p.push(`${name}:h1-behind-sticky-header`);
  for (const [k, v] of [['back', f.back], ['pdf', f.pdf], ['edit', f.edit], ['remove', f.remove]]) {
    if (v && v.hit !== 'self' && v.hit !== 'not-visible') p.push(`${name}:${k}-hit=${v.hit} rect=${JSON.stringify(v.rect)}`);
  }
  return p;
}

function dialogProblems(d, name) {
  const p = [];
  if (!d.open) { p.push(`${name}:did-not-open`); return p; }
  if (d.panel && !d.panel.fullyInViewport) p.push(`${name}:panel-outside-viewport ${JSON.stringify(d.panel)}`);
  for (const b of d.buttons) {
    if (b.disabled) continue;
    if (b.hit !== 'self') p.push(`${name}:button-${b.text || b.aria}-hit=${b.hit} rect=${JSON.stringify(b.rect)}`);
  }
  return p;
}

let ran = 0;
for (let i = from; i < Math.min(to, ALL.length); i++) {
  const [w, h] = ALL[i];
  const key = `${w}x${h}`;
  const ctx = await mobileCtx(browser, cookies, w, h);
  const page = await ctx.newPage();
  const rec = { viewport: key, orientation: h > w ? 'portrait' : 'landscape', problems: [] };
  try {
    // ---------- detail: unlinked (AVAILABLE, no BMR history) ----------
    await page.goto(`${BASE}/properties/${P_UNLINKED}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    rec.plain = { rendered: await settle(page, 'Plot ') };
    rec.plain.facts = await page.evaluate(detailFactsFn);
    rec.plain.m = await page.evaluate(measureFn, { vw: w, vh: h });
    rec.plain.screenshot = await shot(page, `detail-plain-${key}.png`, false);
    if (!/^Plot /.test(rec.plain.facts.h1 || '')) rec.problems.push(`plain:h1=${rec.plain.facts.h1}`);
    if (!rec.plain.facts.currentBmrText || !/No current BMR/i.test(rec.plain.facts.currentBmrText)) rec.problems.push(`plain:expected-no-current-bmr:${(rec.plain.facts.currentBmrText || '').slice(0, 40)}`);
    if (!rec.plain.facts.historyText || !/No history/i.test(rec.plain.facts.historyText)) rec.problems.push(`plain:expected-no-history:${(rec.plain.facts.historyText || '').slice(0, 40)}`);
    for (const p of detailProblems(rec.plain.facts, rec.plain.m, 'plain')) rec.problems.push(p);

    // ---------- detail: linked (ACTIVE BMR + history) ----------
    await page.goto(`${BASE}/properties/${P_LINKED}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    rec.linked = { rendered: await settle(page, 'Plot ') };
    rec.linked.facts = await page.evaluate(detailFactsFn);
    rec.linked.m = await page.evaluate(measureFn, { vw: w, vh: h });
    rec.linked.screenshot = await shot(page, `detail-linked-${key}.png`, false);
    if (!rec.linked.facts.currentBmrText || !/BMR/i.test(rec.linked.facts.currentBmrText)) rec.problems.push(`linked:missing-current-bmr:${(rec.linked.facts.currentBmrText || '').slice(0, 40)}`);
    if (!rec.linked.facts.kvRows.some((r) => /BMR/.test(r.label || ''))) rec.problems.push('linked:missing-bmr-kv');
    for (const p of detailProblems(rec.linked.facts, rec.linked.m, 'linked')) rec.problems.push(p);

    // ---------- edit dialog (open, measure, ESC-close — never save) ----------
    // Dialogs run on the UNLINKED (AVAILABLE) fixture: Remove only renders for
    // AVAILABLE properties with no BMR history, so run them here, not on linked.
    await page.goto(`${BASE}/properties/${P_UNLINKED}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await settle(page, 'Plot ');
    const editBtn = page.locator('main button', { hasText: /^Edit$/ }).first();
    if (await editBtn.count()) {
      await editBtn.click();
      await page.waitForTimeout(600);
      rec.editDialog = await page.evaluate(dialogFactsFn);
      rec.editDialogScreenshot = await shot(page, `dialog-edit-${key}.png`, false);
      for (const p of dialogProblems(rec.editDialog, 'editDialog')) rec.problems.push(p);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(400);
      if (await page.evaluate(() => !!document.querySelector('.sheet-overlay[data-state="open"]'))) rec.problems.push('editDialog:escape-did-not-close');
    } else {
      rec.problems.push('editDialog:edit-button-missing');
    }

    // ---------- remove dialog (open, measure, ESC-close — never confirm) ----------
    const removeBtn = page.locator('main button', { hasText: /^Remove$/ }).first();
    if (await removeBtn.count()) {
      await removeBtn.click();
      await page.waitForTimeout(600);
      rec.removeDialog = await page.evaluate(dialogFactsFn);
      rec.removeDialogScreenshot = await shot(page, `dialog-remove-${key}.png`, false);
      for (const p of dialogProblems(rec.removeDialog, 'removeDialog')) rec.problems.push(p);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(400);
      if (await page.evaluate(() => !!document.querySelector('.sheet-overlay[data-state="open"]'))) rec.problems.push('removeDialog:escape-did-not-close');
    } else {
      rec.problems.push('removeDialog:remove-button-missing');
    }
  } catch (e) {
    rec.problems.push('error:' + String(e).slice(0, 200));
  }
  await ctx.close();
  results.base[key] = rec;
  if (rec.problems.length) results.problems.push({ viewport: key, orientation: rec.orientation, problems: rec.problems });
  ran++;
}

results.generatedAt = new Date().toISOString();
writeJson('sweep-detail-results.json', results);
console.log(JSON.stringify({ chunk: [from, to], ran, stored: Object.keys(results.base).length, problems: results.problems.length }));
await browser.close();