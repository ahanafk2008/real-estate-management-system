import { chromium } from 'playwright';
import { BASE, login, mobileCtx, BMR_ACTIVE, SHOTS } from './lib.mjs';

async function testWizardAlloc() {
  const browser = await chromium.launch({ headless: false });
  const cookies = await login(browser);
  const ctx = await mobileCtx(browser, cookies, 320, 568);
  const page = await ctx.newPage();
  await page.goto(BASE + '/financial/payments/new?bmr=' + BMR_ACTIVE, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(500);

  // Fill Step 1
  const amtInput = page.getByPlaceholder('0.00');
  await amtInput.fill('50000');
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.waitForTimeout(400);

  // Step 2 is Method details. Default is CASH -> Continue enabled
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.waitForTimeout(400);

  // Now on Step 3: Allocation!
  console.log('Now on Step 3 (Allocation)!');
  const allocData = await page.evaluate(() => {
    const list = document.querySelector('ul[aria-label="Allocation targets"]');
    const items = Array.from(list ? list.querySelectorAll('li') : []).slice(0, 5).map(li => {
      const checkbox = li.querySelector('input[type="checkbox"]');
      const label = li.querySelector('p.font-medium')?.textContent;
      const avail = li.querySelector('p.text-muted')?.textContent;
      const input = li.querySelector('input[type="number"]');
      return {
        label,
        avail,
        liRect: li.getBoundingClientRect(),
        cbRect: checkbox?.getBoundingClientRect(),
        inputRect: input?.getBoundingClientRect(),
        overflowing: li.getBoundingClientRect().right > window.innerWidth,
      };
    });
    const autoDistBtn = Array.from(document.querySelectorAll('button')).find(b => b.textContent.includes('Auto-distribute'));
    const docW = document.documentElement.scrollWidth;
    return {
      docW,
      autoDistBtnRect: autoDistBtn?.getBoundingClientRect(),
      items
    };
  });
  console.log('Alloc data at 320px:', JSON.stringify(allocData, null, 2));

  // Click auto-distribute
  const autoBtn = page.getByRole('button', { name: 'Auto-distribute payment' });
  await autoBtn.click();
  await page.waitForTimeout(300);

  const afterAuto = await page.evaluate(() => {
    const list = document.querySelector('ul[aria-label="Allocation targets"]');
    const selectedRows = Array.from(list ? list.querySelectorAll('li') : []).filter(li => li.querySelector('input[type="checkbox"]:checked')).map(li => {
      const input = li.querySelector('input[type="number"]');
      const label = li.querySelector('p.font-medium')?.textContent;
      return {
        label,
        liRect: li.getBoundingClientRect(),
        inputRect: input?.getBoundingClientRect(),
        overflowing: input ? input.getBoundingClientRect().right > window.innerWidth : false,
      };
    });
    const docW = document.documentElement.scrollWidth;
    return { docW, selectedRows: selectedRows.slice(0, 3) };
  });
  console.log('After auto-distribute:', JSON.stringify(afterAuto, null, 2));

  await page.screenshot({ path: `${SHOTS}/wizard-step3-alloc-320x568.png` });
  console.log('Screenshot saved!');

  await browser.close();
}
testWizardAlloc().catch(console.error);
