// Diagnostic: identify the FULL console error texts seen by the forms sweep @480x854
// (ledger recorded ce=2 but only the first message, truncated at 220 chars, is stored).
// READ-ONLY: walks new-form wizard + edit forms, never submits. Writes diag4.json.
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { BASE, login, mobileCtx, settle, OUT, PAY_EDIT, PAY_CLOSED_BMR, BMR_ACTIVE } from './lib.mjs';

const COOKIE_FILE = path.join(OUT, '_cookies.json');
const browser = await chromium.launch({ headless: false });
let cookies;
if (fs.existsSync(COOKIE_FILE)) cookies = JSON.parse(fs.readFileSync(COOKIE_FILE, 'utf8'));
else { cookies = await login(browser); fs.writeFileSync(COOKIE_FILE, JSON.stringify(cookies)); }

const out = { errors: [], marks: [] };
const ctx = await mobileCtx(browser, cookies, 480, 854);
const page = await ctx.newPage();
page.on('console', (m) => {
  if (m.type() !== 'error') return;
  const loc = m.location() || {};
  out.errors.push({ mark: out.marks[out.marks.length - 1] || 'pre', url: loc.url || '', text: m.text().slice(0, 1200) });
});
page.on('pageerror', (e) => out.errors.push({ mark: out.marks[out.marks.length - 1] || 'pre', pageerror: true, text: String((e && e.message) || e).slice(0, 1200) }));
const mark = (n) => { out.marks.push(n); console.log('mark:', n); };

try {
  // Faithful replay of sweep-forms step 1: picker-only page + Find server action.
  await page.goto(BASE + '/financial/payments/new', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await settle(page, 'Record Payment');
  await page.waitForTimeout(500);
  mark('new-picker-only');
  const pickerInput = page.getByPlaceholder(/BMR number or customer name/).first();
  await pickerInput.click({ timeout: 8000 });
  await pickerInput.type('100', { delay: 25 });
  await page.getByRole('button', { name: 'Find' }).first().click({ timeout: 8000 });
  await page.waitForFunction(() => document.querySelectorAll('main ul li button').length > 0, null, { timeout: 25000 });
  await page.waitForTimeout(500);
  mark('picker-find');

  await page.goto(BASE + `/financial/payments/new?bmr=${BMR_ACTIVE}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await settle(page, 'Record Payment');
  await page.waitForTimeout(700);
  mark('new');

  const setter = await page.evaluate(() => {
    const lab = [...document.querySelectorAll('main label')].find((l) => /Amount/.test(l.textContent || ''));
    const id = lab ? lab.getAttribute('for') : null;
    const input = id ? document.getElementById(id) : (lab ? lab.parentElement.querySelector('input') : null);
    if (!input) return 'no-input';
    const set = Object.getOwnPropertyDescriptor(input.constructor.prototype, 'value').set;
    set.call(input, '5000');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return 'ok';
  });
  out.amountFill = setter;
  await page.waitForTimeout(400);
  mark('amount');

  await page.locator('main button[aria-label="Method"]').first().click({ timeout: 8000 });
  await page.waitForTimeout(400);
  mark('method-open');
  try {
    await page.locator('[role="option"]').filter({ hasText: 'Cheque' }).first().click({ timeout: 4000 });
    await page.waitForTimeout(500);
    mark('cheque-selected');
  } catch (e) { out.chequeClick = 'FAIL ' + String(e).slice(0, 120); }

  const cont = page.locator('main button').filter({ hasText: /Continue/ }).first();
  if (await cont.count()) { await cont.click({ timeout: 4000 }).catch((e) => { out.continue1 = 'FAIL ' + String(e).slice(0, 100); }); }
  await page.waitForTimeout(900);
  mark('step2');
  await page.goBack({ waitUntil: 'domcontentloaded' }).catch(() => {});
  await page.waitForTimeout(700);
  mark('back');

  await page.goto(BASE + `/financial/payments/${PAY_EDIT}/edit`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await settle(page, 'Edit Payment');
  await page.waitForTimeout(700);
  mark('edit');
  try {
    await page.locator('main button[aria-label="Method"]').first().click({ timeout: 8000 });
    await page.waitForTimeout(500);
    mark('edit-method-open');
    await page.keyboard.press('Escape');
  } catch (e) { out.editDd = 'FAIL ' + String(e).slice(0, 120); }

  await page.goto(BASE + `/financial/payments/${PAY_CLOSED_BMR}/edit`, { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {});
  await page.waitForTimeout(1500);
  mark('locked-edit');
} finally {
  fs.writeFileSync(path.join(OUT, 'diag4.json'), JSON.stringify(out, null, 1));
  console.log(JSON.stringify({ errors: out.errors.length, marks: out.marks }));
  for (const e of out.errors) console.log(`--- [${e.mark}]${e.pageerror ? ' PAGEERROR' : ''} ${e.url}\n${e.text}\n`);
  await ctx.close();
  await browser.close();
}
