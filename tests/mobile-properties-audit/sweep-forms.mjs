// Properties CREATE (new) sweep — 28 exact viewports, headed mobile Chromium.
// Surfaces: /properties/new form layout, text/number input typing (no submit),
// Meridian dropdowns (Project, Status): open/measure/select, outside-click and
// Escape close, Cancel navigation. NEVER submits the form.
// usage: node sweep-forms.mjs <fromIdx> <toIdxExclusive>
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { BASE, ALL, login, mobileCtx, settle, shot, writeJson, readJson, OUT } from './lib.mjs';
import { measureFn } from './measure.mjs';
import { dropdownFactsFn } from './probe.mjs';

const from = parseInt(process.argv[2] || '0', 10);
const to = parseInt(process.argv[3] || String(ALL.length), 10);
const COOKIE_FILE = path.join(OUT, '_cookies.json');

const browser = await chromium.launch({ headless: false });
let cookies;
if (fs.existsSync(COOKIE_FILE)) cookies = JSON.parse(fs.readFileSync(COOKIE_FILE, 'utf8'));
else { cookies = await login(browser); fs.writeFileSync(COOKIE_FILE, JSON.stringify(cookies)); }

const results = readJson('sweep-forms-results.json', { stage: 'forms', base: {}, problems: [], generatedAt: null });
results.problems = results.problems || [];
const rerunKeys = new Set();
for (let i = from; i < Math.min(to, ALL.length); i++) rerunKeys.add(`${ALL[i][0]}x${ALL[i][1]}`);
results.problems = results.problems.filter((p) => !rerunKeys.has(p.viewport));

function measureProblems(m, name) {
  const p = [];
  if (m.docOverflow > 1) p.push(`${name}:doc-overflow:${m.docOverflow}`);
  if (m.siteOverflow.length) p.push(`${name}:site-overflow:${JSON.stringify(m.siteOverflow.slice(0, 3))}`);
  if (m.offscreenControls.length) p.push(`${name}:offscreen-controls:${JSON.stringify(m.offscreenControls.slice(0, 4))}`);
  if (m.clippedControls.length) p.push(`${name}:clipped-controls:${JSON.stringify(m.clippedControls.slice(0, 3))}`);
  if (m.h1UnderHeader) p.push(`${name}:h1-under-header`);
  return p;
}

function dropdownProblems(d, name) {
  const p = [];
  if (!d.listboxes.length) { p.push(`${name}:listbox-not-rendered`); return p; }
  const lb = d.listboxes[0];
  if (!lb.inViewport) p.push(`${name}:listbox-outside-viewport ${JSON.stringify(lb.rect)}`);
  if (!lb.optionCount) p.push(`${name}:no-options`);
  if (lb.scrollable && lb.firstOpt) {
    // Options reachable only if the box scrolls; verify first option visible on open.
    if (lb.firstOpt.rect.b > lb.rect.b + 1 || lb.firstOpt.rect.t < lb.rect.t - 1) p.push(`${name}:first-option-clipped ${JSON.stringify(lb.firstOpt.rect)}`);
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
    // ---------- static layout + input typing (NEVER submit) ----------
    // Seed history first: Cancel is router.back(), so the page before
    // /properties/new must be a real app page, not about:blank.
    await page.goto(BASE + '/properties', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.goto(BASE + '/properties/new', { waitUntil: 'domcontentloaded', timeout: 60000 });
    rec.rendered = await settle(page, 'New Property');
    rec.facts = await page.evaluate(() => {
      const rectOf = (el) => { const r = el.getBoundingClientRect(); return { l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom), w: Math.round(r.width), h: Math.round(r.height) }; };
      const h1 = document.querySelector('main h1');
      const inputs = [...document.querySelectorAll('main form input:not([type=hidden]), main form textarea')].map((el) => ({ name: el.name, type: el.type, rect: rectOf(el) }));
      const buttons = [...document.querySelectorAll('main form button')].map((b) => ({ text: b.textContent.trim().slice(0, 20), rect: rectOf(b) }));
      return { h1: h1 ? h1.textContent : null, inputs, buttons, scrollH: document.documentElement.scrollHeight };
    });
    if (rec.facts.h1 !== 'New Property') rec.problems.push(`form:h1=${rec.facts.h1}`);
    rec.m = await page.evaluate(measureFn, { vw: w, vh: h });
    rec.screenshot = await shot(page, `form-new-${key}.png`, false);
    for (const p of measureProblems(rec.m, 'form')) rec.problems.push(p);

    // Type into fields (client-side only; no submit, no Enter).
    await page.fill('input[name="plotNumber"]', 'MOB-AUDIT-000');
    await page.fill('input[name="size"]', '3.5');
    await page.fill('input[name="price"]', '450000');
    await page.fill('textarea[name="notes"]', 'mobile audit typing check');
    rec.typed = await page.evaluate(() => ({
      plot: document.querySelector('input[name="plotNumber"]').value,
      size: document.querySelector('input[name="size"]').value,
      price: document.querySelector('input[name="price"]').value,
      notes: document.querySelector('textarea[name="notes"]').value,
    }));
    if (rec.typed.plot !== 'MOB-AUDIT-000') rec.problems.push(`form:plot-input-not-typed:${rec.typed.plot}`);
    if (rec.typed.price !== '450000') rec.problems.push(`form:price-input-not-typed:${rec.typed.price}`);

    // Buttons reachability: scroll to bottom of form, then hit-test.
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await page.waitForTimeout(200);
    rec.bottomButtons = await page.evaluate(() => {
      const vw = innerWidth, vh = innerHeight;
      const hit = (el) => {
        const r = el.getBoundingClientRect();
        const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
        // Off-screen or scrolled under top sticky header (header height ~56px)
        // when checking scrolled-to-bottom state is not an action button problem.
        if (cx < 0 || cx > vw || cy < 56 || cy > vh) return 'offscreen';
        const top = document.elementFromPoint(Math.min(Math.max(cx, 1), vw - 1), Math.min(Math.max(cy, 1), vh - 1));
        if (!top) return 'none';
        return el === top || el.contains(top) || top.contains(el) ? 'self' : `${top.tagName}.${String(top.className).slice(0, 30)}`;
      };
      // Only bottom action buttons (submit & cancel) are expected to be hit-tested
      // after scrolling to the bottom.
      const btns = [...document.querySelectorAll('main form button')];
      return btns.map((b) => ({ text: b.textContent.trim().slice(0, 20), hit: hit(b) }));
    });
    for (const b of rec.bottomButtons) {
      if (b.hit !== 'self' && b.hit !== 'offscreen') {
        // If it's a bottom action button, flag it as a genuine blocker
        if (b.text === 'Cancel' || b.text.includes('Create')) {
          rec.problems.push(`form:button-${b.text}-hit=${b.hit}`);
        }
      }
    }
    // ---------- Project Meridian dropdown ----------
    await page.evaluate(() => window.scrollTo(0, 0));
    const projectTrigger = page.locator('button[aria-haspopup="listbox"]').first();
    await projectTrigger.click();
    await page.waitForTimeout(350);
    rec.projectDd = await page.evaluate(dropdownFactsFn);
    rec.projectDdShot = await shot(page, `form-dd-project-${key}.png`, false);
    for (const p of dropdownProblems(rec.projectDd, 'projectDd')) rec.problems.push(p);
    // Select the 2nd option if present (UI state only; hidden input flip, no submit).
    if (rec.projectDd.listboxes[0] && rec.projectDd.listboxes[0].optionCount > 1) {
      const opts = page.locator('[role="listbox"] [role="option"]');
      await opts.nth(1).click();
      await page.waitForTimeout(250);
      rec.projectSelected = await page.evaluate(() => {
        const hidden = document.querySelector('input[name="projectId"]');
        return hidden ? hidden.value.slice(0, 20) : null;
      });
      if (!rec.projectSelected) rec.problems.push('projectDd:selection-did-not-set-hidden-input');
      if (await page.locator('[role="listbox"]').count()) rec.problems.push('projectDd:did-not-close-after-select');
    }

    // ---------- Status Meridian dropdown: Escape + outside-click close ----------
    const statusTrigger = page.locator('button[aria-haspopup="listbox"]').nth(1);
    await statusTrigger.click();
    await page.waitForTimeout(350);
    rec.statusDd = await page.evaluate(dropdownFactsFn);
    rec.statusDdShot = await shot(page, `form-dd-status-${key}.png`, false);
    for (const p of dropdownProblems(rec.statusDd, 'statusDd')) rec.problems.push(p);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    if (await page.locator('[role="listbox"]').count()) {
      rec.problems.push('statusDd:escape-did-not-close');
      await page.keyboard.press('Escape');
    }
    await statusTrigger.click();
    await page.waitForTimeout(300);
    await page.click('main h1');
    await page.waitForTimeout(300);
    if (await page.locator('[role="listbox"]').count()) rec.problems.push('statusDd:outside-click-did-not-close');

    // ---------- Cancel navigation (router.back, GET only) ----------
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const cancel = page.locator('main form button', { hasText: /^Cancel$/ }).first();
    if (await cancel.count()) {
      await cancel.click();
      await page.waitForTimeout(1200);
      rec.afterCancel = page.url();
      if (!/\/properties(\?|$)/.test(rec.afterCancel)) rec.problems.push(`cancel:navigated-to=${rec.afterCancel}`);
    } else {
      rec.problems.push('form:cancel-button-missing');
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
writeJson('sweep-forms-results.json', results);
console.log(JSON.stringify({ chunk: [from, to], ran, stored: Object.keys(results.base).length, problems: results.problems.length }));
await browser.close();