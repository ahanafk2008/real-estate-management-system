import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
const BASE = 'http://localhost:3000';
const WIDTHS = [320, 360, 375, 390, 393, 402, 428, 430, 440];
// Known-good seeded BMR with development charges (same record the prior
// mobile-dev-charges audit sweeps resolved and stored).
const BMR_FILE = path.join('e:\\real-estate-management-system', 'tests', 'mobile-dev-charges-audit', '_bmr.json');
const BMR = JSON.parse(fs.readFileSync(BMR_FILE, 'utf8')).bmrId as string;
async function staffLogin(page: Page) {
  await page.goto(BASE + '/login');
  await page.fill('input[name="email"]', 'staff@rems-dev.test');
  await page.fill('input[name="password"]', 'password123');
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/dashboard/, { timeout: 60000 });
}

test.describe('bmr dev charges mobile', () => {
  const bmr = BMR;
  for (const w of WIDTHS) {
    test(`mobile ${w}px cards plus dialogs`, async ({ browser }) => {
      test.setTimeout(120000);
      const ctx = await browser.newContext({
        viewport: { width: w, height: 844 }, isMobile: true, hasTouch: true,
      });
      const page = await ctx.newPage();
      const cerrs: string[] = [];
      const perrs: string[] = [];
      page.on('console', (m) => { if (m.type() === 'error') cerrs.push(m.text().slice(0, 160)); });
      page.on('pageerror', (e) => perrs.push(String((e as Error)?.message ?? e).slice(0, 160)));
      await staffLogin(page);
      await page.goto(BASE + '/bmrs/' + bmr + '?tab=dev-charges');
      await page.waitForLoadState('domcontentloaded');
      await expect(page.locator('main h1')).toBeVisible({ timeout: 15000 });
      const ov = await page.evaluate(
        () => Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth));
      expect(ov).toBeLessThanOrEqual(1);
      const cards = await page.locator('main ul.lg\\:hidden li').count();
      const empty = await page.getByText('No development charges').first().isVisible().catch(() => false);
      expect(cards > 0 || empty).toBe(true);
      expect(await page.locator('main table').first().isVisible().catch(() => false)).toBe(false);
      const addBtn = page.locator('main button').filter({ hasText: /Add charge/ }).first();
      // Staff is Class A for dev charges — the Add action must be present.
      await expect(addBtn).toBeVisible({ timeout: 10000 });
      {
        await addBtn.click({ timeout: 10000 });
        const dlg = page.locator('[role="dialog"]:has(h3:text("Add development charge"))');
        await expect(dlg).toBeVisible({ timeout: 10000 });
        const g = await dlg.locator('.sheet-panel').first().boundingBox();
        expect(g!.x).toBeGreaterThanOrEqual(-1);
        expect(g!.x + g!.width).toBeLessThanOrEqual(w + 1);
        const cancel = dlg.getByRole('button', { name: 'Cancel' });
        const submit = dlg.getByRole('button', { name: 'Add Charge' });
        await expect(cancel).toBeVisible();
        await expect(submit).toBeVisible();
        await dlg.locator('input[name="label"]').fill('Verification probe charge');
        await dlg.locator('input[name="amountDue"]').fill('1500.50');
        await dlg.locator('input[name="amountDue"]').fill('');
        await submit.click({ timeout: 10000 }).catch(() => undefined);
        await page.waitForTimeout(400);
        const blocked = await dlg.locator('input[name="amountDue"]')
          .evaluate((el: HTMLInputElement) => !el.checkValidity());
        expect(blocked).toBe(true);
        await cancel.click({ timeout: 10000 });
        await expect(dlg).toBeHidden({ timeout: 10000 });
        await addBtn.click({ timeout: 10000 });
        await expect(dlg).toBeVisible({ timeout: 10000 });
        await page.keyboard.press('Escape');
        await expect(dlg).toBeHidden({ timeout: 10000 });
      }
      // Scope to :visible — at mobile widths the desktop table's Edit button
      // also matches /^Edit$/ but is display:none inside the lg:block wrapper.
      const editBtn = page.locator('main button:visible').filter({ hasText: /^Edit$/ }).first();
      await expect(editBtn).toBeVisible({ timeout: 10000 });
      {
        const h = await editBtn.evaluate((el) => Math.round(el.getBoundingClientRect().height));
        expect(h).toBeGreaterThanOrEqual(44);
        await editBtn.click({ timeout: 10000 });
        const dlg = page.locator('[role="dialog"]:has(h3:text("Edit development charge"))');
        await expect(dlg).toBeVisible({ timeout: 10000 });
        const g = await dlg.locator('.sheet-panel').first().boundingBox();
        expect(g!.x).toBeGreaterThanOrEqual(-1);
        expect(g!.x + g!.width).toBeLessThanOrEqual(w + 1);
        await page.keyboard.press('Escape');
        await expect(dlg).toBeHidden({ timeout: 10000 });
      }
      const trigger = page.getByRole('button', { name: 'BMR section' });
      await expect(trigger).toBeVisible();
      await trigger.click({ timeout: 10000 });
      const list = page.locator('[role="listbox"]');
      await expect(list).toBeVisible({ timeout: 10000 });
      const lb = await list.boundingBox();
      expect(lb!.x).toBeGreaterThanOrEqual(-1);
      expect(lb!.x + lb!.width).toBeLessThanOrEqual(w + 1);
      await page.keyboard.press('Escape');
      await expect(list).toBeHidden({ timeout: 10000 });
      expect(cerrs).toEqual([]);
      expect(perrs).toEqual([]);
      await ctx.close();
    });
  }
  test('tablet 768 plus desktop 1280 plus payments guard', async ({ browser }) => {
    test.setTimeout(180000);
    const t = await browser.newContext({ viewport: { width: 768, height: 1024 }, isMobile: true, hasTouch: true });
    const tp = await t.newPage();
    await staffLogin(tp);
    await tp.goto(BASE + '/bmrs/' + bmr + '?tab=dev-charges');
    await tp.waitForLoadState('domcontentloaded');
    await expect(tp.locator('main h1')).toBeVisible({ timeout: 15000 });
    expect(await tp.evaluate(
      () => Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth)
    )).toBeLessThanOrEqual(1);
    await t.close();
    const d = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const dp = await d.newPage();
    await staffLogin(dp);
    await dp.goto(BASE + '/bmrs/' + bmr + '?tab=dev-charges');
    await dp.waitForLoadState('domcontentloaded');
    await expect(dp.locator('main table').first()).toBeVisible({ timeout: 15000 });
    expect(await dp.locator('main ul.lg\\:hidden').count()).toBe(1);
    expect(await dp.locator('main ul.lg\\:hidden li').first().isVisible().catch(() => false)).toBe(false);
    await d.close();
    const p = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const pp = await p.newPage();
    await staffLogin(pp);
    await pp.goto(BASE + '/financial/payments');
    await pp.waitForLoadState('domcontentloaded');
    await expect(pp.locator('main h1')).toBeVisible({ timeout: 15000 });
    expect(await pp.evaluate(
      () => Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth)
    )).toBeLessThanOrEqual(1);
    await p.close();
  });
});