// Properties fix-pass verification — HEADED Chromium, visible UI.
// Covers: dropdown viewport clipping fix (PropertyForm MeridianSelect) across
// the required viewports + scroll/resize re-measure, list/detail/create/edit
// flows, and an attributed console + HTTP ledger (JS errors, React errors,
// 404/500s). Read-mostly: the only write is one edit round-trip on the DEMO
// fixture that is restored in the same run; nothing is created or removed.
// usage: node tests/properties-fixpass/verify.mjs
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BASE, login, mobileCtx, settle } from '../mobile-properties-audit/lib.mjs';

const OUT = path.dirname(fileURLToPath(import.meta.url));
const SHOTS = path.join(OUT, 'shots');
fs.mkdirSync(SHOTS, { recursive: true });

const P_UNLINKED = '00000000-0000-4000-8000-de0000000112'; // DEMO-112, AVAILABLE, no BMR history
const P_LINKED = '00000000-0000-0000-0000-000000000303'; // plot 104, ACTIVE BMR link

const LANDSCAPE = [[568, 320], [640, 360], [667, 375], [812, 375], [844, 390], [852, 393], [915, 412], [932, 430]];
const PORTRAIT = [[320, 568], [390, 844], [430, 932]];
const DESKTOP = [[1280, 720], [1280, 800], [1536, 864], [1920, 1080]];

const results = { passes: [], fails: [], notes: [], ledger: [], sweep: {}, meta: {} };
const pass = (name) => { results.passes.push(name); console.log(`  PASS ${name}`); };
const fail = (name, detail) => { results.fails.push(`${name} — ${detail}`); console.log(`  FAIL ${name} — ${detail}`); };
const note = (text) => { results.notes.push(text); console.log(`  NOTE ${text}`); };
function check(name, ok, detail = '') { ok ? pass(name) : fail(name, detail); return ok; }

// Attaches a listener set for one sink to a page; closeSink removes exactly
// that set when its step closes.
function instrument(page, sink, cap = 2000) {
  const onConsole = (msg) => {
    const type = msg.type();
    if (type === 'error' || type === 'warning') {
      sink.console.push({ type, text: msg.text().slice(0, cap), loc: msg.location()?.url ?? '' });
    }
  };
  const onError = (err) => sink.console.push({ type: 'pageerror', text: String(err?.message ?? err).slice(0, cap) });
  const onFailed = (req) => sink.failed.push({ url: req.url(), err: req.failure()?.errorText ?? '' });
  const onResp = (res) => { if (res.status() >= 400) sink.http.push({ status: res.status(), url: res.url() }); };
  page.on('console', onConsole);
  page.on('pageerror', onError);
  page.on('requestfailed', onFailed);
  page.on('response', onResp);
  sink.__dispose = () => {
    page.off('console', onConsole);
    page.off('pageerror', onError);
    page.off('requestfailed', onFailed);
    page.off('response', onResp);
  };
  return sink;
}
const newSink = () => ({ console: [], http: [], failed: [] });
function closeSink(step, sink) {
  if (sink.console.length || sink.http.length || sink.failed.length) results.ledger.push({ step, ...sink });
  sink.__dispose?.();
  delete sink.__dispose;
  return sink;
}
const shot = (page, name, fullPage = false) =>
  page.screenshot({ path: path.join(SHOTS, name), fullPage }).then(() => name).catch(() => null);

// Sheet/CenteredDialog/ConfirmDialog all render a `.sheet-panel` inside their
// role="dialog" overlay. The AppShell nav drawer and the notification popover
// also carry role="dialog", so every dialog query is scoped to real sheets.
const sheet = (p) => p.locator('div[role="dialog"]:has(.sheet-panel)');

// Opens the property Edit sheet, tolerating a click that lands during the
// router.refresh() re-render right after a save.
async function openEdit(p) {
  const notes = p.locator('#property-edit-form input[name="notes"]');
  for (let i = 0; i < 5; i++) {
    if ((await notes.count()) && (await notes.first().isVisible())) return true;
    await p.locator('button', { hasText: /^Edit$/ }).first().click({ timeout: 5000 }).catch(() => {});
    try {
      await notes.first().waitFor({ state: 'visible', timeout: 3000 });
      await p.waitForTimeout(250); // let the sheet's enter animation settle
      return true;
    } catch { /* retry */ }
  }
  return false;
}
const closeEditSheet = (p) =>
  sheet(p).filter({ hasText: /Edit Property/ }).first().waitFor({ state: 'hidden', timeout: 15000 }).then(() => true).catch(() => false);

// Saves the property Edit sheet deterministically: click first, and if the
// click cannot land (sheet mid-animation), submit the very same form the
// button submits — identical server-action path.
async function saveEdit(p) {
  const btn = sheet(p).locator('button', { hasText: /^Save$/ }).last();
  for (let i = 0; i < 3; i++) {
    if (!(await p.locator('#property-edit-form').count())) return true;
    try { await btn.click({ timeout: 4000 }); } catch { /* fall back below */ }
    if (await closeEditSheet(p)) return true;
    await p.waitForTimeout(300);
  }
  const submitted = await p.evaluate(() => {
    const form = document.getElementById('property-edit-form');
    if (!form) return false;
    form.requestSubmit();
    return true;
  }).catch(() => false);
  if (submitted) await closeEditSheet(p);
  return submitted;
}

// Persist whatever evidence exists if the flow is interrupted by an uncaught
// error, instead of losing the whole run.
process.on('uncaughtException', (e) => {
  results.fails.push(`crash: ${String(e).slice(0, 500)}`);
  try { fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify(results, null, 1)); } catch {}
  console.error(e);
  process.exit(1);
});

// Viewport facts for the open Meridian listbox.
const ddFacts = () => {
  const list = document.querySelector('[role="listbox"]');
  if (!list) return { open: false };
  const r = list.getBoundingClientRect();
  const trig = document.querySelector('button[aria-haspopup="listbox"][aria-expanded="true"]');
  const t = trig ? trig.getBoundingClientRect() : null;
  const opts = [...list.querySelectorAll('[role="option"]')].map((o) => {
    const b = o.getBoundingClientRect();
    return { t: Math.round(b.top), b: Math.round(b.bottom) };
  });
  return {
    open: true,
    rect: { t: Math.round(r.top), b: Math.round(r.bottom), l: Math.round(r.left), rr: Math.round(r.right), h: Math.round(r.height) },
    trigger: t ? { t: Math.round(t.top), b: Math.round(t.bottom) } : null,
    placement: t && r.bottom <= t.top + 1 ? 'above' : t && r.top >= t.bottom - 1 ? 'below' : 'overlap',
    vw: window.innerWidth, vh: window.innerHeight,
    insideViewport: r.top >= -0.5 && r.bottom <= window.innerHeight + 0.5 && r.left >= -0.5 && r.right <= window.innerWidth + 0.5,
    clientH: list.clientHeight, scrollH: list.scrollHeight,
    scrollable: list.scrollHeight > list.clientHeight + 1,
    maxHeight: list.style.maxHeight || '(none)',
    optionCount: opts.length, firstOption: opts[0] ?? null, lastOption: opts.at(-1) ?? null,
  };
};


const browser = await chromium.launch({ headless: false, args: ['--window-size=1440,960'] });
let cookies;
try {
  cookies = await login(browser);
  pass('login (UI + TOTP) reached /dashboard');
} catch (e) {
  fail('login', String(e).slice(0, 300));
  await browser.close();
  process.exit(1);
}
results.meta.cookies = cookies.length;

const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
await ctx.addCookies(cookies);
const page = await ctx.newPage();
// NOTE: no run-wide instrument() here — each step below attaches exactly one
// per-step sink (and detaches it in closeSink), so every console event is
// recorded exactly once. An earlier revision also attached an orphaned
// run-wide sink on this page, which double-recorded every event.

// ---------------------------------------------------------------- A. LIST ---
console.log('A. Properties list');
let s = newSink();
try {
instrument(page, s, 6000);
await page.goto(`${BASE}/properties`, { waitUntil: 'domcontentloaded', timeout: 60000 });
check('list: renders', await settle(page, 'Properties', 30000), page.url());
check('list: h1 = Properties', (await page.locator('main h1').first().innerText()).trim() === 'Properties');
const cards0 = await page.locator('main a[href^="/properties/"]:not([href="/properties/new"])').count();
note(`list: ${cards0} property links on page 1`);
await shot(page, 'list-desktop-grid.png');

await page.locator('form[role="search"] input[name="q"]').fill('DEMO-112');
await page.locator('form[role="search"] input[name="q"]').press('Enter');
await page.waitForURL(/q=DEMO-112/, { timeout: 30000 });
await settle(page, 'Properties', 30000);
const cardsSearch = await page.locator('main a[href^="/properties/"]:not([href="/properties/new"])').count();
check('list: search q=DEMO-112 returns 1 card', cardsSearch === 1, `cards=${cardsSearch} url=${page.url()}`);

await page.goto(`${BASE}/properties`, { waitUntil: 'domcontentloaded' });
await settle(page, 'Properties');
await page.locator('main a', { hasText: /^Available$/ }).first().click();
await page.waitForURL(/status=AVAILABLE/, { timeout: 30000 });
await settle(page, 'Properties');
const availableCards = await page.locator('main a[href^="/properties/"]:not([href="/properties/new"])').count();
check('list: status filter chip → ?status=AVAILABLE', availableCards > 0, `url=${page.url()} cards=${availableCards}`);

await page.locator('main a[aria-pressed]', { hasText: 'List' }).click();
await page.waitForURL(/view=list/, { timeout: 30000 });
await settle(page, 'Properties');
const listRows = await page.locator('main ul > li').count();
check('list: list-view toggle renders rows', listRows > 0, `url=${page.url()} rows=${listRows}`);
await shot(page, 'list-desktop-listview.png');
await page.locator('main a[aria-pressed]', { hasText: 'Grid' }).click();
await page.waitForURL(/view=grid/, { timeout: 30000 });
await settle(page, 'Properties');
check('list: grid-view toggle back', (await page.locator('main a[aria-pressed]').filter({ hasText: 'Grid' }).getAttribute('aria-pressed')) === 'true');

await page.goto(`${BASE}/properties`, { waitUntil: 'domcontentloaded' });
await settle(page, 'Properties');
const next = page.locator('main nav a', { hasText: /^Next$/ }).last();
if (await next.count()) {
  await next.click();
  await page.waitForURL(/page=2/, { timeout: 30000 });
  await settle(page, 'Properties');
  const cards2 = await page.locator('main a[href^="/properties/"]:not([href="/properties/new"])').count();
  check('list: pagination next → page 2', cards2 > 0, `url=${page.url()} cards=${cards2}`);
  await page.locator('main nav a', { hasText: /^(Prev|Previous)$/ }).last().click();
  await page.waitForURL(/page=1/, { timeout: 30000 }).catch(() => {});
  check('list: pagination prev → page 1', !/page=2/.test(page.url()), page.url());
} else {
  note('list: single page of results — no active Next link to click');
  check('list: pagination component present', (await page.locator('main nav').count()) > 0, 'no nav rendered');
}

await page.goto(`${BASE}/properties?q=zzz-no-such-plot`, { waitUntil: 'domcontentloaded' });
await settle(page, 'Properties');
check('list: empty search shows EmptyState', (await page.locator('main').innerText()).includes('No properties found'));
} catch (e) { fail('A.list crashed', String(e).slice(0, 300)); }
closeSink('A.list', s);

// ------------------------------------------------ B. DETAIL (unlinked) ------
console.log('B. Property detail — unlinked (DEMO-112)');
s = newSink();
let dText = '';
try {
instrument(page, s, 6000);
await page.goto(`${BASE}/properties/${P_UNLINKED}`, { waitUntil: 'domcontentloaded' });
check('detail: renders Plot DEMO-112', await settle(page, 'Plot DEMO-112', 30000), page.url());
dText = await page.locator('main').innerText();
check('detail: Property / Current BMR / activity sections', /Property/.test(dText) && /Current BMR/.test(dText) && /No current BMR/.test(dText));
check('detail: Remove offered (AVAILABLE + unlinked + ADMIN)', /Remove/.test(dText));
await shot(page, 'detail-unlinked-full.png', true);

// Back link
await page.locator('main a', { hasText: /^Back$/ }).first().click();
await page.waitForURL(/\/properties(\?|$)/, { timeout: 30000 });
check('detail: Back → /properties', /\/properties(\?|$)/.test(page.url()), page.url());

// PDF sheet: open → Generate → Download
await page.goto(`${BASE}/properties/${P_UNLINKED}`, { waitUntil: 'domcontentloaded' });
await settle(page, 'Plot DEMO-112');
await page.locator('button', { hasText: 'Generate PDF' }).first().click();
await page.waitForTimeout(600);
const pdfSheet = sheet(page).filter({ hasText: /Generate property PDF/i });
check('detail: PDF sheet opens', (await pdfSheet.count()) === 1);
check('detail: PDF sheet shows picker + Share PDF action', /Share PDF/.test(await pdfSheet.innerText()));
const genBtn = pdfSheet.locator('button', { hasText: /^Generate \(/ }).first();
check('detail: PDF sheet has Generate (n)', (await genBtn.count()) > 0);
if (await genBtn.count()) {
  // Download-kind generate: the sheet closes on success and a .pdf download is emitted.
  const dl = page.waitForEvent('download', { timeout: 45000 }).catch(() => null);
  await genBtn.click();
  const file = await dl;
  await page.waitForTimeout(1500);
  check('detail: Generate → .pdf download emitted + sheet closed',
    !!file && /\.pdf$/i.test(file.suggestedFilename()) && (await pdfSheet.count()) === 0,
    file ? `${file.suggestedFilename()} sheetOpen=${await pdfSheet.count()}` : `no download event; sheetOpen=${await pdfSheet.count()}`);
}
await page.keyboard.press('Escape');
await page.waitForTimeout(500);

// Edit round-trip: change notes → Save → verify → restore → Save
check('detail: Edit dialog opens with form', await openEdit(page));
const editForm = page.locator('#property-edit-form');
const originalNotes = await editForm.locator('input[name="notes"]').inputValue();
const tempNotes = `[fixpass ${Date.now()}] projection check`;
await editForm.locator('input[name="notes"]').fill(tempNotes);
await saveEdit(page);
await page.reload({ waitUntil: 'domcontentloaded' });
await settle(page, 'Plot DEMO-112', 30000);
check('detail: dialog closed after Save', (await page.locator('#property-edit-form').count()) === 0);
check('detail: saved notes visible after refresh', (await page.locator('main').innerText()).includes(tempNotes));
check('detail: reopen shows persisted notes',
  (await openEdit(page)) && (await page.locator('#property-edit-form input[name="notes"]').inputValue()) === tempNotes);
await page.locator('#property-edit-form input[name="notes"]').fill(originalNotes);
await saveEdit(page);
await page.reload({ waitUntil: 'domcontentloaded' });
await settle(page, 'Plot DEMO-112', 30000);
check('detail: original notes restored', (await page.locator('main').innerText()).includes(originalNotes || '—') || originalNotes === '', `notes="${originalNotes}"`);

// Edit → change → Cancel leaves state untouched
check('detail: Edit reopens for the cancel check', await openEdit(page));
await page.locator('#property-edit-form input[name="notes"]').fill('should-not-persist');
await sheet(page).locator('button', { hasText: /^Cancel$/ }).click();
await page.waitForTimeout(800);
check('detail: Cancel discards edits',
  (await openEdit(page)) && (await page.locator('#property-edit-form input[name="notes"]').inputValue()) === originalNotes);
await page.keyboard.press('Escape');
await page.waitForTimeout(400);

// Remove sheet: open + dependency review, never confirm
const removeBtn = page.locator('button', { hasText: /^Remove$/ }).first();
if (await removeBtn.count()) {
  const rmSheet = sheet(page).filter({ hasText: /Remove this property/i });
  await removeBtn.click({ timeout: 5000 }).catch(() => {});
  const rmOpened = await rmSheet.first().waitFor({ state: 'visible', timeout: 10000 }).then(() => true).catch(() => false);
  const rmText = rmOpened ? await rmSheet.first().innerText() : '';
  check('detail: Remove sheet opens (no confirm performed)', rmOpened && /Remove this property/i.test(rmText), rmText.slice(0, 120).replace(/\n/g, ' '));
  await shot(page, 'detail-remove-sheet.png');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(800);
  check('detail: Remove sheet dismissed without removal', (await page.locator('main').innerText()).includes('Plot DEMO-112'));
} else {
  note('detail: Remove button not rendered for this fixture/role');
}
} catch (e) { fail('B.detail-unlinked crashed', String(e).slice(0, 300)); }
closeSink('B.detail-unlinked', s);

// ------------------------------------------------ B2. DETAIL (BMR-linked) ---
console.log('B2. Property detail — BMR-linked (plot 104)');
s = newSink();
try {
instrument(page, s, 6000);
await page.goto(`${BASE}/properties/${P_LINKED}`, { waitUntil: 'domcontentloaded' });
check('detail-linked: renders Plot 104', await settle(page, 'Plot 104', 30000), page.url());
dText = await page.locator('main').innerText();
check('detail-linked: active BMR block shown', /Current BMR/.test(dText) && !/No current BMR/.test(dText));
check('detail-linked: Remove hidden (has BMR history)', !/\bRemove\b/.test(dText));
await shot(page, 'detail-linked-full.png', true);
const bmrLink = page.locator('main a[href^="/bmrs/"]').first();
if (await bmrLink.count()) {
  const href = await bmrLink.getAttribute('href');
  await bmrLink.click();
  await page.waitForTimeout(2500);
  check('detail-linked: BMR link opens a real page (no 404)', !(await page.locator('text=404').count()), `href=${href} url=${page.url()}`);
  await page.goto(`${BASE}/properties/${P_LINKED}`, { waitUntil: 'domcontentloaded' });
  await settle(page, 'Plot 104');
}
// Edit dialog on a linked property: open → cancel
check('detail-linked: Edit dialog opens', await openEdit(page));
await sheet(page).locator('button', { hasText: /^Cancel$/ }).click();
await page.waitForTimeout(500);
check('detail-linked: Edit dialog cancelled', (await page.locator('#property-edit-form').count()) === 0);
} catch (e) { fail('B2.detail-linked crashed', String(e).slice(0, 300)); }
closeSink('B2.detail-linked', s);

// -------------------------------------------------------------- C. CREATE ---
console.log('C. Properties create form');
s = newSink();
try {
instrument(page, s, 6000);
// Read the fixture's owning project + the plot total first, so the run can
// prove it writes nothing.
await page.goto(`${BASE}/properties?q=DEMO-112`, { waitUntil: 'domcontentloaded' });
await settle(page, 'Properties', 30000);
const cardText = await page.locator('main a[href^="/properties/"]:not([href="/properties/new"])').first().innerText();
const ownerProject = cardText.split('\n')[0].trim();
await page.goto(`${BASE}/properties`, { waitUntil: 'domcontentloaded' });
await settle(page, 'Properties', 30000);
const totalBefore = Number((await page.locator('main').innerText()).match(/(\d+) plots across all projects/)?.[1] ?? -1);
await page.goto(`${BASE}/properties/new`, { waitUntil: 'domcontentloaded' });
check('create: renders', await settle(page, 'New Property', 30000), page.url());

// 1) Native `required` blocks a fully empty submit (no navigation, no POST).
await page.locator('main button', { hasText: /^Create Property$/ }).click();
await page.waitForTimeout(600);
const nativeBlocked = await page.evaluate(() => {
  const el = document.querySelector('input[name="plotNumber"]');
  return { path: location.pathname, invalid: el ? !el.validity.valid : null };
});
check('create: native required blocks empty submit (no navigation)',
  nativeBlocked.path === '/properties/new' && nativeBlocked.invalid === true, JSON.stringify(nativeBlocked));

// 2) Client-side guard: native-required fields filled, Project still empty.
await page.locator('input[name="plotNumber"]').fill('DEMO-112');
await page.locator('input[name="price"]').fill('1234');
await page.locator('main button', { hasText: /^Create Property$/ }).click();
await page.waitForTimeout(700);
check('create: missing project shows client validation message',
  (await page.locator('main').innerText()).includes('Project is required') && /\/properties\/new$/.test(page.url()),
  page.url());

// open Project dropdown, measure, select the project that OWNS DEMO-112
const projTrigger = page.locator('button[aria-haspopup="listbox"]').nth(0);
await projTrigger.click();
await page.waitForTimeout(350);
let dd = await page.evaluate(ddFacts);
check('create: Project dropdown opens inside viewport (1440x900)', dd.open && dd.insideViewport, JSON.stringify(dd.rect));
results.sweep['desktop-1440x900-project'] = dd;
await shot(page, 'create-project-dropdown-desktop.png');
const opts = page.locator('[role="listbox"] [role="option"]');
const optCount = await opts.count();
check('create: Project dropdown has options', optCount > 1, `options=${optCount}`);
check('create: dropdown lists the owning project', (await opts.filter({ hasText: ownerProject }).count()) === 1, `ownerProject="${ownerProject}"`);
await opts.filter({ hasText: ownerProject }).first().click();
await page.waitForTimeout(300);
check('create: selecting a project closes the list', (await page.locator('[role="listbox"]').count()) === 0);
check('create: hidden projectId input set', ((await page.locator('input[name="projectId"]').inputValue()) || '').length > 0);
const chosenProjectId = await page.locator('input[name="projectId"]').inputValue();

// Status dropdown: keyboard open + select BOOKED
const statusTrigger = page.locator('button[aria-haspopup="listbox"]').nth(1);
await statusTrigger.focus();
await page.keyboard.press('ArrowDown');
await page.waitForTimeout(350);
dd = await page.evaluate(ddFacts);
check('create: Status dropdown opens via keyboard inside viewport', dd.open && dd.insideViewport, JSON.stringify(dd.rect));
results.sweep['desktop-1440x900-status'] = dd;
await shot(page, 'create-status-dropdown-desktop.png');
await page.keyboard.press('ArrowDown');
await page.keyboard.press('Enter');
await page.waitForTimeout(300);
check('create: keyboard select closes + sets hidden status', (await page.locator('input[name="status"]').inputValue()) !== 'AVAILABLE', `status=${await page.locator('input[name="status"]').inputValue()}`);

// typing into the text/number fields
await page.locator('input[name="plotNumber"]').fill('DEMO-112');
await page.locator('input[name="size"]').fill('7.5');
await page.locator('input[name="sizeUnit"]').fill('katha');
await page.locator('input[name="price"]').fill('1234');
await page.locator('textarea[name="notes"]').fill('fixpass typing check');
check('create: typed values held', (await page.locator('input[name="size"]').inputValue()) === '7.5');

// server round-trip without mutation: duplicate plot inside the SAME project
await page.locator('main button', { hasText: /^Create Property$/ }).click();
await page.waitForTimeout(3000);
const dupText = await page.locator('main').innerText();
check('create: duplicate submit surfaces server conflict (no row created)',
  /already exists/i.test(dupText) && /\/properties\/new/.test(page.url()),
  dupText.replace(/\n/g, ' ').slice(0, 200));
await shot(page, 'create-duplicate-validation.png');

// project dropdown keeps working after the failed submit
const dupFormProject = await page.locator('input[name="projectId"]').inputValue();
check('create: project selection preserved after failed submit', dupFormProject === chosenProjectId, `${dupFormProject} vs ${chosenProjectId}`);

// nothing was written: the list total is unchanged
await page.goto(`${BASE}/properties`, { waitUntil: 'domcontentloaded' });
await settle(page, 'Properties', 30000);
const totalAfter = Number((await page.locator('main').innerText()).match(/(\d+) plots across all projects/)?.[1] ?? -1);
check('create: plot total unchanged (no row created)', totalBefore === totalAfter && totalBefore > 0, `before=${totalBefore} after=${totalAfter}`);

// Cancel returns to the list (history below is seeded from /properties)
await page.goto(`${BASE}/properties/new`, { waitUntil: 'domcontentloaded' });
await settle(page, 'New Property', 30000);
await page.locator('main button', { hasText: /^Cancel$/ }).click();
await page.waitForTimeout(1500);
check('create: Cancel → /properties', /\/properties(\?|$)/.test(page.url()), page.url());
} catch (e) { fail('C.create crashed', String(e).slice(0, 300)); }
closeSink('C.create', s);

// --------------------------------------------------- D. DROPDOWN SWEEP ------
console.log('D. Dropdown viewport sweep (both Meridian dropdowns)');
async function sweepViewport(w, h, kind) {
  const c = kind === 'desktop'
    ? await browser.newContext({ viewport: { width: w, height: h } })
    : await mobileCtx(browser, cookies, w, h);
  if (kind === 'desktop') await c.addCookies(cookies);
  const p = await c.newPage();
  const sink = instrument(p, newSink());
  const key = `${w}x${h}`;
  const rec = { key, kind, dropdowns: {}, problems: [] };
  try {
    await p.goto(`${BASE}/properties`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await p.goto(`${BASE}/properties/new`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await settle(p, 'New Property', 30000);
    for (const [label, idx] of [['project', 0], ['status', 1]]) {
      const trig = p.locator('button[aria-haspopup="listbox"]').nth(idx);
      await trig.click();
      await p.waitForTimeout(300);
      const dd = await p.evaluate(ddFacts);
      let lastReachable = null;
      let afterScroll = null;
      if (dd.open && dd.scrollable) {
        lastReachable = await p.evaluate(() => {
          const list = document.querySelector('[role="listbox"]');
          list.scrollTop = list.scrollHeight;
          const rows = list.querySelectorAll('[role="option"]');
          const b = rows[rows.length - 1].getBoundingClientRect();
          const r = list.getBoundingClientRect();
          return b.bottom <= r.bottom + 1 && b.top >= r.top - 1;
        });
        afterScroll = await p.evaluate(ddFacts);
      }
      rec.dropdowns[label] = { ...dd, lastReachable, afterScrollRect: afterScroll?.rect ?? null, afterScrollInside: afterScroll?.insideViewport ?? null };
      if (!dd.open) rec.problems.push(`${label}:not-rendered`);
      else {
        if (!dd.insideViewport) rec.problems.push(`${label}:outside-viewport ${JSON.stringify(dd.rect)} vh=${dd.vh}`);
        if (dd.placement === 'overlap') rec.problems.push(`${label}:overlaps-trigger`);
        if (dd.scrollable && lastReachable === false) rec.problems.push(`${label}:last-option-unreachable`);
        if (afterScroll && !afterScroll.insideViewport) rec.problems.push(`${label}:scrolled-outside-viewport ${JSON.stringify(afterScroll.rect)}`);
      }
      await shot(p, `dd-${label}-${key}.png`);
      await p.keyboard.press('Escape');
      await p.waitForTimeout(250);
    }
  } catch (e) {
    rec.problems.push('error:' + String(e).slice(0, 200));
  }
  closeSink(`D.sweep ${key} (${kind})`, sink);
  await c.close();
  return rec;
}

for (const [w, h] of LANDSCAPE) {
  let rec;
  try { rec = await sweepViewport(w, h, 'landscape'); }
  catch (e) { rec = { key: `${w}x${h}`, kind: 'landscape', dropdowns: {}, problems: [`crash:${String(e).slice(0, 200)}`] }; }
  results.sweep[`${w}x${h}`] = rec;
  check(`sweep landscape ${w}x${h}: both dropdowns usable + in-viewport`, rec.problems.length === 0,
    rec.problems.join('; ') || `project=${JSON.stringify(rec.dropdowns.project?.rect)} status=${JSON.stringify(rec.dropdowns.status?.rect)}`);
}
for (const [w, h] of PORTRAIT) {
  let rec;
  try { rec = await sweepViewport(w, h, 'portrait'); }
  catch (e) { rec = { key: `${w}x${h}`, kind: 'portrait', dropdowns: {}, problems: [`crash:${String(e).slice(0, 200)}`] }; }
  results.sweep[`${w}x${h}`] = rec;
  check(`sweep portrait ${w}x${h}: both dropdowns usable + in-viewport`, rec.problems.length === 0,
    rec.problems.join('; ') || `project=${JSON.stringify(rec.dropdowns.project?.rect)} status=${JSON.stringify(rec.dropdowns.status?.rect)}`);
}
for (const [w, h] of DESKTOP) {
  let rec;
  try { rec = await sweepViewport(w, h, 'desktop'); }
  catch (e) { rec = { key: `${w}x${h}`, kind: 'desktop', dropdowns: {}, problems: [`crash:${String(e).slice(0, 200)}`] }; }
  results.sweep[`${w}x${h}`] = rec;
  check(`sweep desktop ${w}x${h}: both dropdowns usable + in-viewport`, rec.problems.length === 0,
    rec.problems.join('; ') || `project=${JSON.stringify(rec.dropdowns.project?.rect)} status=${JSON.stringify(rec.dropdowns.status?.rect)}`);
}

// Rotation + scroll re-measure (568x320 ⇄ 320x568) with the list left open
console.log('D2. Rotation / scroll re-measure with the list open');
{
try {
  const c = await mobileCtx(browser, cookies, 568, 320);
  const p = await c.newPage();
  const sink = instrument(p, newSink());
  await p.goto(`${BASE}/properties`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await p.goto(`${BASE}/properties/new`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await settle(p, 'New Property', 30000);
  const rot = { rotation: {}, scroll: {} };
  await p.locator('button[aria-haspopup="listbox"]').nth(0).click();
  await p.waitForTimeout(300);
  rot.rotation.before = await p.evaluate(ddFacts);
  await p.setViewportSize({ width: 320, height: 568 });
  await p.waitForTimeout(700);
  rot.rotation.afterRotate = await p.evaluate(ddFacts);
  await shot(p, 'dd-project-rotated-320x568.png');
  check('rotation: open list stays inside viewport after 568x320 → 320x568',
    rot.rotation.afterRotate.open && rot.rotation.afterRotate.insideViewport,
    JSON.stringify(rot.rotation.afterRotate.rect));
  await p.setViewportSize({ width: 568, height: 320 });
  await p.waitForTimeout(700);
  rot.rotation.afterRotateBack = await p.evaluate(ddFacts);
  check('rotation: open list stays inside viewport after rotating back',
    rot.rotation.afterRotateBack.open && rot.rotation.afterRotateBack.insideViewport,
    JSON.stringify(rot.rotation.afterRotateBack.rect));
  await p.keyboard.press('Escape');
  await p.waitForTimeout(300);

  await p.locator('button[aria-haspopup="listbox"]').nth(1).click();
  await p.waitForTimeout(300);
  rot.scroll.before = await p.evaluate(ddFacts);
  await p.mouse.wheel(0, 400);
  await p.waitForTimeout(700);
  rot.scroll.afterScroll = await p.evaluate(ddFacts);
  rot.scroll.closedAfterScroll = !rot.scroll.afterScroll.open;
  check('scroll: list stays glued + inside viewport (or dismisses when trigger leaves)',
    rot.scroll.closedAfterScroll || rot.scroll.afterScroll.insideViewport,
    JSON.stringify({ before: rot.scroll.before.rect, after: rot.scroll.afterScroll.open ? rot.scroll.afterScroll.rect : 'closed' }));
  results.sweep.rotation = rot;
  closeSink('D2.rotation-scroll', sink);
  await c.close();
} catch (e) { fail('D2.rotation-scroll crashed', String(e).slice(0, 300)); }
}

// ------------------------------------------------------------- REPORT -------
results.meta.finishedAt = new Date().toISOString();
results.meta.consoleEvents = results.ledger.reduce((n, l) => n + l.console.length, 0);
results.meta.httpErrors = results.ledger.reduce((n, l) => n + l.http.length, 0);
results.meta.failedRequests = results.ledger.reduce((n, l) => n + l.failed.length, 0);
fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify(results, null, 1));

console.log('\n-- console / HTTP ledger --');
if (!results.ledger.length) console.log('  (clean: no console errors/warnings, no >=400 responses, no failed requests)');
for (const l of results.ledger) {
  console.log(`  [${l.step}] console=${l.console.length} http=${l.http.length} failed=${l.failed.length}`);
  for (const c of l.console.slice(0, 6)) console.log(`     ${c.type}: ${c.text.slice(0, 200)}`);
  for (const h of l.http.slice(0, 6)) console.log(`     HTTP ${h.status}: ${h.url.slice(0, 200)}`);
  for (const f of l.failed.slice(0, 6)) console.log(`     FAILED: ${f.url.slice(0, 200)} ${f.err}`);
}
console.log('\n-- dropdown sweep summary --');
for (const [k, rec] of Object.entries(results.sweep)) {
  if (!rec.dropdowns) continue;
  const fmt = (d) => d && d.rect ? `${d.placement} t=${d.rect.t} b=${d.rect.b} (vh=${d.vh}) scroll=${d.scrollable} maxH=${d.maxHeight}` : 'n/a';
  console.log(`  ${k}: project[${fmt(rec.dropdowns.project)}] status[${fmt(rec.dropdowns.status)}] problems=${rec.problems.length}`);
}
console.log(`\nTOTAL: ${results.passes.length} passed, ${results.fails.length} failed`);
if (results.fails.length) { console.log('FAILURES:'); for (const f of results.fails) console.log(`  - ${f}`); }

await ctx.close();
await browser.close();
process.exit(results.fails.length ? 1 : 0);
