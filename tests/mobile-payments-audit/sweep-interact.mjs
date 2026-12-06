// Interaction sweep (read-only): search typing, status chips, pagination,
// list → detail navigation and back, wizard step walk with the custom method
// dropdown, edit-form dropdown behaviour, plus 404 / bad-parameter probes.
// Nothing is submitted: no cancel, bounce, refund, receipt or payment write.
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { BASE, ALL, login, mobileCtx, settle, shot, writeJson, readJson, OUT } from './lib.mjs';
import { payListFactsFn, payDetailFactsFn, payDialogFactsFn, payFormFactsFn } from './probe.mjs';
import { PAY_ACTIVE_CHEQUE, PAY_EDIT, BMR_ACTIVE } from './lib.mjs';

const from = parseInt(process.argv[2] || '0', 10);
const to = parseInt(process.argv[3] || String(ALL.length), 10);
const COOKIE_FILE = path.join(OUT, '_cookies.json');
const browser = await chromium.launch({ headless: false });
let cookies;
if (fs.existsSync(COOKIE_FILE)) cookies = JSON.parse(fs.readFileSync(COOKIE_FILE, 'utf8'));
else { cookies = await login(browser); fs.writeFileSync(COOKIE_FILE, JSON.stringify(cookies)); }

const results = readJson('sweep-interact-results.json', { stage: 'interact', base: {}, problems: [], ledgers: [] });
results.problems = results.problems || [];
results.ledgers = results.ledgers || [];
const rerun = new Set();
for (let i = from; i < Math.min(to, ALL.length); i++) rerun.add(`${ALL[i][0]}x${ALL[i][1]}`);
results.problems = results.problems.filter((p) => !rerun.has(p.viewport));
results.ledgers = results.ledgers.filter((l) => !rerun.has(l.viewport));
const step = async (rec, name, fn) => {
  try { rec[name] = await fn(); } catch (e) { rec[name] = { failed: String(e).split('\n')[0].slice(0, 200) }; rec.problems.push(`${name}:${String(e).split('\n')[0].slice(0, 140)}`); }
};

let ran = 0;
for (let i = from; i < Math.min(to, ALL.length); i++) {
  const [w, h] = ALL[i];
  const key = `${w}x${h}`;
  fs.appendFileSync(path.join(OUT, 'progress.log'), `${new Date().toISOString()} interact START ${key}\n`);
  const ctx = await mobileCtx(browser, cookies, w, h);
  const page = await ctx.newPage();
  const led = { consoleErrs: [], pageErrs: [], bad: [] };
  page.on('console', (m) => { if (m.type() === 'error') led.consoleErrs.push(m.text().slice(0, 250)); });
  page.on('pageerror', (e) => led.pageErrs.push(String((e && e.message) || e).slice(0, 250)));
  page.on('response', (r) => { const s = r.status(); if (s >= 400) led.bad.push(`${s} ${r.method()} ${r.url().slice(0, 130)}`); });
  const rec = { viewport: key, orientation: h > w ? 'portrait' : 'landscape', problems: [] };

  // A. Search typing on the list (real keystrokes + Enter).
  await step(rec, 'searchType', async () => {
    await page.goto(BASE + '/financial/payments', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await settle(page, 'Payments');
    const box = page.locator('main form[role="search"] input').first();
    await box.click({ timeout: 8000 });
    await box.type('DEMO-RCP-0005', { delay: 25 });
    const typed = await box.inputValue();
    await box.press('Enter');
    await page.waitForTimeout(1600);
    const facts = await page.evaluate(payListFactsFn);
    if (typed !== 'DEMO-RCP-0005') rec.problems.push(`search:typed=${typed}`);
    if (!/q=DEMO-RCP-0005/.test(facts.url)) rec.problems.push(`search:url=${facts.url}`);
    if (!/1 payment/.test(facts.subtitle || '')) rec.problems.push(`search:subtitle=${facts.subtitle}`);
    return { typed, url: facts.url, subtitle: facts.subtitle, cards: facts.cards };
  });

  // A2. Status chip taps (client-side route change). Start from a clean list —
  // chip links preserve any residual ?q= left by the search step.
  await step(rec, 'chipTap', async () => {
    await page.goto(BASE + '/financial/payments', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await settle(page, 'Payments');
    await page.waitForTimeout(500);
    const chip = (label) => page.locator('main a').filter({ hasText: new RegExp(`^${label}$`) }).first();
    await chip('Cancelled').click({ timeout: 8000 });
    await settle(page, 'Payments');
    await page.waitForTimeout(1200);
    const cancelled = await page.evaluate(payListFactsFn);
    if (!/status=CANCELLED/.test(cancelled.url)) rec.problems.push(`chip:url=${cancelled.url}`);
    const sub = (cancelled.subtitle || '').match(/^(\d+)/);
    if (!sub || Number(sub[1]) < 1) rec.problems.push(`chip:subtitle=${cancelled.subtitle}`);
    await chip('Bounced').click({ timeout: 8000 });
    await settle(page, 'Payments');
    await page.waitForTimeout(1200);
    const bounced = await page.evaluate(payListFactsFn);
    await chip('All').click({ timeout: 8000 });
    await settle(page, 'Payments');
    await page.waitForTimeout(1200);
    const all = await page.evaluate(payListFactsFn);
    return { cancelledUrl: cancelled.url, cancelledSub: cancelled.subtitle, cancelledPills: cancelled.statusPills, bouncedUrl: bounced.url, bouncedSub: bounced.subtitle, bouncedPills: bounced.statusPills, allUrl: all.url, allSub: all.subtitle };
  });

  // A3. Pagination tap (clean URL so page 2 exists regardless of prior filters).
  await step(rec, 'pagination', async () => {
    await page.goto(BASE + '/financial/payments', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await settle(page, 'Payments');
    await page.waitForTimeout(500);
    const next = page.locator('main nav a').filter({ hasText: /^2$/ }).first();
    await next.click({ timeout: 8000 });
    await settle(page, 'Payments');
    await page.waitForTimeout(1200);
    const p2 = await page.evaluate(payListFactsFn);
    if (!/page=2/.test(p2.url)) rec.problems.push(`pager:url=${p2.url}`);
    return { url: p2.url, pagination: p2.paginationText, cards: p2.cards };
  });

  // A4. List → detail → back.
  await step(rec, 'listToDetail', async () => {
    await page.goto(BASE + '/financial/payments', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await settle(page, 'Payments');
    await page.waitForTimeout(400);
    // The table variant is display:none at every mobile width; an unfiltered
    // .first() could resolve to its hidden links and time out (diag1).
    const firstRow = page.locator('main ul li a:visible, main table tbody a:visible').first();
    await firstRow.click({ timeout: 8000 });
    await page.waitForTimeout(2200);
    const f = await page.evaluate(payDetailFactsFn);
    if (!/\/financial\/payments\/[0-9a-f-]{36}$/.test(f.url)) rec.problems.push(`nav:url=${f.url}`);
    if (!f.h1) rec.problems.push('nav:no-h1');
    if (f.notFound) rec.problems.push('nav:404');
    await page.goBack({ waitUntil: 'domcontentloaded' });
    await settle(page, 'Payments');
    await page.waitForTimeout(600);
    const back = await page.evaluate(payListFactsFn);
    if (!/^Payments/.test(back.h1 || '')) rec.problems.push(`nav:back-h1=${back.h1}`);
    return { detailUrl: f.url, detailH1: f.h1, backUrl: back.url, backH1: back.h1 };
  });

  // B. Detail interactions: bounce dialog on a CHEQUE payment, then Escape.
  await step(rec, 'detailBounce', async () => {
    await page.goto(BASE + `/financial/payments/${PAY_ACTIVE_CHEQUE}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await settle(page, null);
    await page.waitForTimeout(500);
    const before = await page.evaluate(payDetailFactsFn);
    const dlgBase = await page.evaluate(() => document.querySelectorAll('[role="dialog"]').length);
    const btn = page.getByRole('button', { name: 'Bounce cheque' }).first();
    let tapped = true;
    try { await btn.click({ timeout: 8000 }); } catch (e) { tapped = false; rec.problems.push(`bounce:tap-failed:${String(e).split('\n')[0].slice(0, 90)}`); }
    if (!tapped) {
      await page.evaluate(() => { const b = [...document.querySelectorAll('main button')].find((x) => /Bounce cheque/.test(x.textContent || '')); if (b) b.click(); });
      await page.waitForTimeout(600);
    }
    const dlg = await page.evaluate(payDialogFactsFn);
    if (!dlg.open) rec.problems.push('bounce:dialog-not-open');
    await shot(page, `interact-bounce-dialog-${key}.png`, false);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(420);
    // The app shell keeps 2 dialogs mounted at baseline — only a growth over
    // the pre-tap count means the confirm dialog stayed open.
    const dlgAfterEsc = await page.evaluate(() => document.querySelectorAll('[role="dialog"]').length);
    if (dlgAfterEsc > dlgBase) rec.problems.push(`bounce:dialog-left-open:${dlgAfterEsc}>${dlgBase}`);

  // C. Picker → wizard hand-off, then the deterministic BMR-100 wizard walk.
  const fillByLabel = (labelRe, value) => page.evaluate(({ labelRe, value }) => {
    const re = new RegExp(labelRe);
    const lab = [...document.querySelectorAll('main label')].find((l) => re.test(l.textContent || ''));
    if (!lab) return 'no-label';
    const id = lab.getAttribute('for');
    let input = id ? document.getElementById(id) : null;
    if (!input) { const wrap = lab.closest('div'); input = wrap ? wrap.querySelector('input, textarea') : null; }
    if (!input) return 'no-input';
    const setter = Object.getOwnPropertyDescriptor(input.constructor.prototype, 'value').set;
    setter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return 'ok';
  }, { labelRe, value });

  await step(rec, 'pickerSearch', async () => {
    await page.goto(BASE + '/financial/payments/new', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await settle(page, 'Record Payment');
    await page.waitForTimeout(400);
    const input = page.getByPlaceholder(/BMR number or customer name/).first();
    await input.click({ timeout: 8000 });
    await input.type('100', { delay: 30 });
    await page.getByRole('button', { name: 'Find' }).first().click({ timeout: 8000 });
    await page.waitForFunction(() => document.querySelectorAll('main ul li button').length > 0, null, { timeout: 25000 });
    await page.waitForTimeout(200);
    const listed = await page.evaluate(payFormFactsFn);
    await shot(page, `interact-picker-${key}.png`, false);
    await page.locator('main ul li button').first().click({ timeout: 8000 });
    await page.waitForTimeout(2500);
    const after = await page.evaluate(payFormFactsFn);
    if (!/bmr=/.test(after.url)) rec.problems.push(`picker:url=${after.url}`);
    if (!after.stepNav && !after.stepHeading && !after.stepList) rec.problems.push('picker:wizard-not-mounted');
    return { listedOptions: listed.pickerOptions.length, firstOption: (listed.pickerOptions[0] || {}).text, url: after.url, step: after.stepNav ? after.stepNav.ariaLabel : null };
  });

  await step(rec, 'wizardStep1', async () => {
    await page.goto(BASE + `/financial/payments/new?bmr=${BMR_ACTIVE}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await settle(page, 'Record Payment');
    await page.waitForTimeout(600);
    const f = await page.evaluate(payFormFactsFn);
    const nav = f.stepNav ? f.stepNav.ariaLabel : null;
    // Landscape >=640px: the disclosure trigger collapses to 0x0 (diag1) — the
    // step heading carries the same text, so accept either signal.
    if (!/Step 1 of 4: Payment information/.test(nav || '') && !/Step 1 of 4: Payment information/.test(f.stepHeading || '')) rec.problems.push(`w1:stepnav=${nav}`);
    if (!/Step 1 of 4: Payment information/.test(f.stepHeading || '')) rec.problems.push(`w1:heading=${f.stepHeading}`);
    const cont = f.controls.find((c) => /^Continue$/.test(c.text));
    if (!cont) rec.problems.push('w1:no-continue');
    else if (!cont.disabled) rec.problems.push('w1:continue-enabled-empty');
    if (!f.controls.some((c) => /^Back$/.test(c.text))) rec.problems.push('w1:no-back');
    if (!f.summaryText) rec.problems.push('w1:no-ledger-summary');
    if (f.stepList && f.stepList.scrollW > f.stepList.clientW + 1) rec.problems.push(`w1:steplist-hscroll:${f.stepList.scrollW}>${f.stepList.clientW}`);
    await shot(page, `interact-wizard-step1-${key}.png`, false);
    return { nav, heading: f.stepHeading, continueDisabled: cont ? cont.disabled : null, labels: f.labels.map((l) => l.text), summary: f.summaryText, stepper: f.stepNav, stepList: f.stepList ? { items: f.stepList.items, rect: f.stepList.rect } : null };
  });

  await step(rec, 'methodDropdown', async () => {
    const amountFill = await fillByLabel('Amount', '5000');
    if (amountFill !== 'ok') rec.problems.push(`w1:amount-fill=${amountFill}`);
    await page.waitForTimeout(300);
    const trigger = page.locator('main button[aria-label="Method"]').first();
    await trigger.click({ timeout: 8000 });
    await page.waitForTimeout(350);
    const open = await page.evaluate(payFormFactsFn);
    const lb = open.listbox;
    if (!lb) { rec.problems.push('method:listbox-not-found'); return { amountFill }; }
    if (lb.options.length !== 4) rec.problems.push(`method:options=${lb.options.length}`);
    if (!lb.inView) rec.problems.push(`method:listbox-outside-vp:${JSON.stringify(lb.rect)}`);
    // Popup scrolls its options internally (maxHeight + overflow-y auto) —
    // per-option geometry only matters when the popup cannot scroll.
    if (!(lb.scrollH > lb.clientH + 1)) {
      for (const o of lb.options) if (o.rect.t < -1 || o.rect.b > h + 1) rec.problems.push(`method:option-out-of-vp:${o.text}:${JSON.stringify(o.rect)}`);
    }
    await shot(page, `interact-method-listbox-${key}.png`, false);
    const geom = { rect: lb.rect, position: lb.position, maxH: lb.maxH, options: lb.options.map((o) => o.text), scrollH: lb.scrollH, clientH: lb.clientH };
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    const afterEsc = await page.evaluate(() => document.querySelectorAll('[role="listbox"]').length);
    geom.closedOnEscape = afterEsc === 0;
    if (afterEsc !== 0) rec.problems.push('method:escape-did-not-close');
    await trigger.click({ timeout: 8000 });
    await page.waitForTimeout(300);
    await page.mouse.click(Math.round(w - 4), Math.round(h / 2));
    await page.waitForTimeout(300);
    const afterOutside = await page.evaluate(() => document.querySelectorAll('[role="listbox"]').length);
    geom.closedOnOutside = afterOutside === 0;
    if (afterOutside !== 0) rec.problems.push('method:outside-click-did-not-close');
    return { amountFill, geom };
  });

  await step(rec, 'wizardStep2ToReview', async () => {
    const out = {};
    // Re-open the dropdown and choose Cheque (fits the CHEQUE fixture rules).
    await page.locator('main button[aria-label="Method"]').first().click({ timeout: 8000 });
    await page.waitForTimeout(300);
    await page.locator('[role="listbox"] li, [role="listbox"] [role="option"]').filter({ hasText: 'Cheque' }).first().click({ timeout: 8000 });
    await page.waitForTimeout(400);
    const step1 = await page.evaluate(payFormFactsFn);
    out.chequeFieldsOnStep1 = step1.labels.map((l) => l.text);
    const cont1 = step1.controls.find((c) => /^Continue$/.test(c.text));
    out.continueEnabledAfterAmount = cont1 ? !cont1.disabled : null;
    if (!out.continueEnabledAfterAmount) rec.problems.push('w1:continue-still-disabled-after-amount');
    await page.getByRole('button', { name: 'Continue' }).first().click({ timeout: 8000 });
    await page.waitForTimeout(500);
    const s2 = await page.evaluate(payFormFactsFn);
    out.step2Nav = s2.stepNav ? s2.stepNav.ariaLabel : null;
    out.step2Labels = s2.labels.map((l) => l.text);
    if (!/Step 2 of 4: Method details/.test(out.step2Nav || '') && !/Step 2 of 4: Method details/.test(s2.stepHeading || '')) rec.problems.push(`w2:stepnav=${out.step2Nav}`);
    const cont2 = s2.controls.find((c) => /^Continue$/.test(c.text));
    out.continueEnabledStep2Empty = cont2 ? !cont2.disabled : null;
    if (out.continueEnabledStep2Empty) rec.problems.push('w2:continue-enabled-with-empty-cheque-fields');
    if (!s2.controls.some((c) => /^Previous$/.test(c.text))) rec.problems.push('w2:no-previous');
    await shot(page, `interact-wizard-step2-${key}.png`, false);
    const cn = await fillByLabel('Cheque number', 'AUDIT-CHK-0001');
    const bn = await fillByLabel('Bank name', 'Audit Bank');
    out.fill = { chequeNumber: cn, bankName: bn };
    if (cn !== 'ok' || bn !== 'ok') rec.problems.push(`w2:fill=${cn}/${bn}`);
    await page.waitForTimeout(400);
    const s2b = await page.evaluate(payFormFactsFn);
    const cont2b = s2b.controls.find((c) => /^Continue$/.test(c.text));
    out.continueEnabledStep2Filled = cont2b ? !cont2b.disabled : null;
    if (!out.continueEnabledStep2Filled) rec.problems.push('w2:continue-disabled-after-required-fields');
    await page.getByRole('button', { name: 'Continue' }).first().click({ timeout: 8000 });
    await page.waitForTimeout(500);
    const s3 = await page.evaluate(payFormFactsFn);
    out.step3Nav = s3.stepNav ? s3.stepNav.ariaLabel : null;
    if (!/Step 3 of 4: Allocation/.test(out.step3Nav || '') && !/Step 3 of 4: Allocation/.test(s3.stepHeading || '')) rec.problems.push(`w3:stepnav=${out.step3Nav}`);
    out.step3 = { targets: s3.targets.length, controls: s3.controls.length, headings: s3.headings.map((x) => x.text), summary: s3.summaryText };
    const cont3 = s3.controls.find((c) => /^Continue$/.test(c.text));
    out.continueEnabledStep3Empty = cont3 ? !cont3.disabled : null;
    await shot(page, `interact-wizard-step3-${key}.png`, false);
    const firstTarget = page.locator('main ul[aria-label="Allocation targets"] input[type="checkbox"]').first();
    let targetTapped = true;
    try { await firstTarget.click({ timeout: 8000 }); } catch { targetTapped = false; }
    if (!targetTapped) { await page.evaluate(() => { const c = document.querySelector('main ul[aria-label="Allocation targets"] input[type="checkbox"]'); if (c) c.click(); }); rec.problems.push('w3:target-tap-offscreen'); }
    await page.waitForTimeout(350);
    const amountInput = page.locator('main input[aria-label^="Amount for"]').first();
    let amountFilled = false;
    try { await amountInput.fill('1000', { timeout: 6000 }); amountFilled = true; } catch { rec.problems.push('w3:amount-input-unreachable'); }
    await page.waitForTimeout(400);
    const s3b = await page.evaluate(payFormFactsFn);
    const cont3b = s3b.controls.find((c) => /^Continue$/.test(c.text));
    out.continueEnabledAfterAllocation = cont3b ? !cont3b.disabled : null;
    await shot(page, `interact-wizard-step3-selected-${key}.png`, false);
    if (out.continueEnabledAfterAllocation) {
      await page.getByRole('button', { name: 'Continue' }).first().click({ timeout: 8000 });
      await page.waitForTimeout(600);
      const s4 = await page.evaluate(payFormFactsFn);
      out.step4Nav = s4.stepNav ? s4.stepNav.ariaLabel : null;
      if (!/Step 4 of 4: Review/.test(out.step4Nav || '') && !/Step 4 of 4: Review/.test(s4.stepHeading || '')) rec.problems.push(`w4:stepnav=${out.step4Nav}`);
      const submit = s4.controls.find((c) => /Record Payment/.test(c.text));
      out.submitPresent = !!submit;
      out.submitEnabled = submit ? !submit.disabled : null;
      out.submitInView = submit ? submit.inView : null;
      out.reviewSummary = s4.summaryText;
      out.reviewBanners = s4.banners;
      if (!submit) rec.problems.push('w4:no-submit-button');
      if (submit && !submit.inView) rec.problems.push(`w4:submit-out-of-view:${JSON.stringify(submit.rect)}`);
      await shot(page, `interact-wizard-step4-review-${key}.png`, false);
      // Walk back to the allocation step — never submit.
      await page.getByRole('button', { name: 'Previous' }).first().click({ timeout: 8000 });
      await page.waitForTimeout(400);
      const s3c = await page.evaluate(payFormFactsFn);
      out.step3AfterBack = s3c.stepNav ? s3c.stepNav.ariaLabel : null;
      if (!/Step 3 of 4: Allocation/.test(out.step3AfterBack || '') && !/Step 3 of 4: Allocation/.test(s3c.stepHeading || '')) rec.problems.push(`w3:back-nav=${out.step3AfterBack}`);
      out.backKeptSelection = s3c.targets.some((t) => t.checked);
      if (!out.backKeptSelection) rec.problems.push('w3:selection-lost-on-back');
    }
    return out;
  });

  // D. Edit form: prefill, dropdown geometry/keyboard, target list.
  await step(rec, 'editForm', async () => {
    await page.goto(BASE + `/financial/payments/${PAY_EDIT}/edit`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await settle(page, 'Edit Payment');
    await page.waitForTimeout(600);
    const f = await page.evaluate(payFormFactsFn);
    const out = { h1: f.h1, labels: f.labels.map((l) => l.text), inputs: f.controls.filter((c) => c.tag === 'INPUT').map((c) => ({ type: c.type, value: c.value, rect: c.rect })), targets: f.targets.length, notFound: f.notFound };
    if (!/Edit Payment/.test(f.h1 || '')) rec.problems.push(`edit:h1=${f.h1}`);
    if (f.notFound) rec.problems.push('edit:404');
    if (!f.controls.some((c) => /Save Changes/.test(c.text))) rec.problems.push('edit:no-save');
    if (!f.controls.some((c) => /^Cancel$/.test(c.text))) rec.problems.push('edit:no-cancel');
    if (!f.targets.length) rec.problems.push('edit:no-targets');
    const trigger = page.locator('main button[aria-label="Method"]').first();
    out.trigger = { hasPopup: await trigger.getAttribute('aria-haspopup'), expanded: await trigger.getAttribute('aria-expanded'), rect: await trigger.boundingBox() };
    await shot(page, `interact-edit-${key}.png`, false);
    await trigger.click({ timeout: 8000 });
    await page.waitForTimeout(350);
    const openFacts = await page.evaluate(payFormFactsFn);
    out.listbox = openFacts.listbox;
    if (!openFacts.listbox) rec.problems.push('edit:listbox-not-found');
    else {
      if (!openFacts.listbox.inView) rec.problems.push(`edit:listbox-outside-vp:${JSON.stringify(openFacts.listbox.rect)}`);
      const lbScrollable = openFacts.listbox.scrollH > openFacts.listbox.clientH + 1;
      const off = lbScrollable ? [] : openFacts.listbox.options.filter((o) => o.rect.t < -1 || o.rect.b > h + 1);
      if (off.length) rec.problems.push(`edit:options-off-vp:${JSON.stringify(off.slice(0, 2))}`);
    }
    await shot(page, `interact-edit-listbox-${key}.png`, false);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(320);
    out.closedOnEscape = (await page.evaluate(() => document.querySelectorAll('[role="listbox"]').length)) === 0;
    if (!out.closedOnEscape) rec.problems.push('edit:escape-did-not-close');
    await page.locator('main button[aria-label="Method"]').first().press('ArrowDown');
    await page.waitForTimeout(320);
    out.openedByArrowDown = (await page.evaluate(() => document.querySelectorAll('[role="listbox"]').length)) > 0;
    await page.keyboard.press('Escape');
    await page.waitForTimeout(250);
    return out;
  });

  // E. Bad-parameter / missing-record probes (only at two viewports).
  if (key === '390x844' || key === '568x320' || key === '844x390') {
    await step(rec, 'probes', async () => {
      const paths = [
        ['bad-uuid-detail', '/financial/payments/not-a-uuid'],
        ['missing-uuid-detail', '/financial/payments/00000000-0000-0000-0000-000000000000'],
        ['missing-bmr-new', '/financial/payments/new?bmr=00000000-0000-0000-0000-000000000000'],
        ['bad-status-filter', '/financial/payments?status=BOGUS'],
        ['lowercase-status', '/financial/payments?status=active'],
        ['page-999', '/financial/payments?page=999'],
        ['page-abc', '/financial/payments?page=abc'],
        ['page-zero', '/financial/payments?page=0'],
        ['page-negative', '/financial/payments?page=-1'],
        ['quote-search', '/financial/payments?q=%27%20OR%201%3D1--'],
        ['percent-search', '/financial/payments?q=%25'],
        ['long-search', '/financial/payments?q=' + 'x'.repeat(200)],
      ];
      const rows = [];
      for (const [name, p] of paths) {
        const resp = await page.goto(BASE + p, { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => null);
        await page.waitForTimeout(1400);
        const info = await page.evaluate(() => ({
          url: location.pathname + location.search,
          h1: (document.querySelector('main h1') || {}).textContent || null,
          text: document.body.innerText.replace(/\s+/g, ' ').trim().slice(0, 180),
          notFoundUI: /This page could not be found|404/i.test(document.body.innerText || ''),
          hasTable: !!document.querySelector('main table'),
          emptyState: /No payments/i.test(document.body.innerText || ''),
          pagination: (document.querySelector('main nav') || {}).innerText ? document.querySelector('main nav').innerText.replace(/\s+/g, ' ').trim().slice(0, 60) : null,
        }));
        rows.push({ name, path: p, status: resp ? resp.status() : null, ...info });
      }
      return rows;
    });
  }

    const refundHref = (before.actions.find((a) => a.href && /refunds\/new/.test(a.href)) || {}).href || null;
    if (!refundHref || !/payment=/.test(refundHref)) rec.problems.push(`bounce:refund-href=${refundHref}`);
    return { tapped, dialogTitle: dlg.title, dialogRect: dlg.panelRect, confirmDisabled: (dlg.buttons.find((b) => /Mark as bounced/.test(b.text)) || {}).disabled, refundHref, receiptBtn: (before.actions.find((a) => /Receipt/.test(a.text)) || {}).text || null };
  });



  await ctx.close();
  results.base[key] = rec;
  const expected = /not-a-uuid|00000000-0000-0000-0000-000000000000/;
  const unexpected = led.bad.filter((u) => !expected.test(u));
  const exp404 = led.bad.filter((u) => expected.test(u));
  results.ledgers.push({ viewport: key, ce: led.consoleErrs.length, pe: led.pageErrs.length, bad: led.bad.slice(0, 10), expected404: exp404.length, unexpected: unexpected.length });
  const ign = led.consoleErrs.filter((t) => !/React DevTools|HMR/i.test(t));
  if (ign.length) rec.problems.push(`ledger:console:${ign.slice(0, 2).join(' | ').slice(0, 220)}`);
  if (led.pageErrs.length) rec.problems.push(`ledger:pageerror:${led.pageErrs.slice(0, 2).join(' | ').slice(0, 220)}`);
  if (unexpected.length) rec.problems.push(`ledger:http:${unexpected.slice(0, 3).join(' | ').slice(0, 250)}`);
  if (rec.problems.length) results.problems.push({ viewport: key, orientation: rec.orientation, problems: rec.problems });
  results.generatedAt = new Date().toISOString();
  writeJson('sweep-interact-results.json', results); // incremental: a crash keeps completed viewports
  fs.appendFileSync(path.join(OUT, 'progress.log'), `${new Date().toISOString()} interact END ${key} problems=${rec.problems.length} ${rec.problems.slice(0, 3).join(' | ').slice(0, 200)}\n`);
  ran++;
}
results.generatedAt = new Date().toISOString();
writeJson('sweep-interact-results.json', results);
console.log(JSON.stringify({ ran, stored: Object.keys(results.base).length, problems: results.problems.length }));
for (const p of results.problems) console.log(`${p.viewport}: ${p.problems.join(' ;; ')}`);
await browser.close();
