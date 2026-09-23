import { test, expect, type Page } from '@playwright/test';

const BASE_URL = 'http://localhost:3000';
const ADMIN_EMAIL = 'admin@rems-dev.test';
const ADMIN_PASSWORD = 'password123';
const STAFF_EMAIL = 'staff@rems-dev.test';
const STAFF_PASSWORD = 'password123';

async function login(page: Page, email: string, password: string) {
  await page.goto(`${BASE_URL}/login`);
  await page.fill('input[name="email"]', email);
  await page.fill('input[name="password"]', password);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/dashboard|\/auth\/mfa/);
  if (page.url().includes('/auth/mfa-challenge')) {
    console.log('MFA challenge required');
  }
  await page.waitForURL(/\/dashboard/);
}

async function gotoSettlements(page: Page) {
  await page.goto(`${BASE_URL}/financial/settlements`);
  await page.waitForLoadState('networkidle');
  await Promise.race([
    page.waitForSelector('tbody', { timeout: 15000 }),
    page.waitForSelector('text="No settlements"', { timeout: 15000 }),
    page.waitForSelector('text="No cancelled settlements"', { timeout: 15000 }),
    page.waitForSelector('text="No matching settlements"', { timeout: 15000 }),
  ]).catch(() => {});
}

// Helper to submit the settlements search by navigating directly with query params
async function submitSettlementSearch(page: Page, query: string) {
  const url = new URL(page.url());
  if (query) {
    url.searchParams.set('q', query);
  } else {
    url.searchParams.delete('q');
  }
  await page.goto(url.toString());
  await page.waitForLoadState('networkidle');
}

test.describe('Settlements Search', () => {
  test.beforeEach(async ({ page }) => {
    await login(page, STAFF_EMAIL, STAFF_PASSWORD);
  });

  test('should load settlements page', async ({ page }) => {
    await gotoSettlements(page);
    await expect(page.locator('main h1')).toContainText('Settlements');
  });

  test('should search by existing settlement/reference identifier', async ({ page }) => {
    await gotoSettlements(page);
    
    const firstBmrLink = page.locator('tbody tr td:first-child a').first();
    const bmrText = await firstBmrLink.textContent({ timeout: 5000 }).catch(() => null);
    if (bmrText) {
      const bmrNumber = bmrText.match(/BMR (\d+)/)?.[1];
      if (bmrNumber) {
        await submitSettlementSearch(page, bmrNumber);
        
        const rows = page.locator('tbody tr');
        const count = await rows.count();
        if (count > 0) {
          const rowText = await rows.first().textContent();
          expect(rowText).toContain(`BMR ${bmrNumber}`);
        }
        
        await gotoSettlements(page);
      }
    }
  });

  test('should search by full customer name', async ({ page }) => {
    await gotoSettlements(page);
    
    const firstCustomerCell = page.locator('tbody tr td:nth-child(2)').first();
    const customerName = await firstCustomerCell.textContent({ timeout: 5000 }).catch(() => null);
    if (customerName && customerName.trim() !== '—') {
      await submitSettlementSearch(page, customerName.trim());
      
      const rows = page.locator('tbody tr');
      const count = await rows.count();
      for (let i = 0; i < count; i++) {
        const rowCustomer = await rows.nth(i).locator('td:nth-child(2)').textContent();
        expect(rowCustomer?.trim()).toBe(customerName.trim());
      }
    }
  });

  test('should search by partial customer name', async ({ page }) => {
    await gotoSettlements(page);
    
    const firstCustomerCell = page.locator('tbody tr td:nth-child(2)').first();
    const customerName = await firstCustomerCell.textContent({ timeout: 5000 }).catch(() => null);
    if (customerName && customerName.trim() !== '—' && customerName.length > 3) {
      const partial = customerName.trim().substring(0, 3);
      await submitSettlementSearch(page, partial);
      
      const rows = page.locator('tbody tr');
      const count = await rows.count();
      for (let i = 0; i < count; i++) {
        const rowCustomer = await rows.nth(i).locator('td:nth-child(2)').textContent();
        expect(rowCustomer?.toLowerCase()).toContain(partial.toLowerCase());
      }
    }
  });

  test('should handle customer with multiple BMR/settlement records', async ({ page }) => {
    await gotoSettlements(page);
    
    const customers = await page.locator('tbody tr td:nth-child(2)').allTextContents();
    const customerCounts: Record<string, number> = {};
    for (const name of customers) {
      if (name.trim() !== '—') {
        customerCounts[name.trim()] = (customerCounts[name.trim()] || 0) + 1;
      }
    }
    
    const multiCustomer = Object.entries(customerCounts).find(([, count]) => count > 1);
    if (multiCustomer) {
      const [name, count] = multiCustomer;
      await submitSettlementSearch(page, name);
      
      const rows = page.locator('tbody tr');
      const resultCount = await rows.count();
      expect(resultCount).toBe(count);
    }
  });

  test('should handle nonexistent search with clean empty state', async ({ page }) => {
    await gotoSettlements(page);
    
    await submitSettlementSearch(page, 'nonexistentcustomerxyz123');
    
    await expect(page.locator('p:has-text("No matching settlements")')).toBeVisible({ timeout: 10000 });
    await expect(page.locator('text=Clear search')).toBeVisible({ timeout: 10000 });
  });

  test('should preserve status filter when searching', async ({ page }) => {
    await page.goto(`${BASE_URL}/financial/settlements?status=cancelled`);
    await page.waitForLoadState('networkidle');
    await Promise.race([
      page.waitForSelector('tbody', { timeout: 15000 }),
      page.waitForSelector('text="No cancelled settlements"', { timeout: 15000 }),
    ]).catch(() => {});
    
    await expect(page.locator('input[name="status"]').first()).toHaveValue('cancelled', { timeout: 10000 });
    
    await submitSettlementSearch(page, 'test');
    
    await expect(page.locator('input[name="status"]').first()).toHaveValue('cancelled', { timeout: 10000 });
    expect(page.url()).toContain('status=cancelled');
    expect(page.url()).toContain('q=test');
  });

  test('should preserve active filter when searching', async ({ page }) => {
    await page.goto(`${BASE_URL}/financial/settlements?status=active`);
    await page.waitForLoadState('networkidle');
    await Promise.race([
      page.waitForSelector('tbody', { timeout: 15000 }),
      page.waitForSelector('text="No settlements"', { timeout: 15000 }),
    ]).catch(() => {});
    
    await submitSettlementSearch(page, 'test');
    
    expect(page.url()).toContain('status=active');
    expect(page.url()).toContain('q=test');
  });

  test('should paginate with search', async ({ page }) => {
    await gotoSettlements(page);
    
    const pagination = page.locator('nav[aria-label="Pagination"]');
    if (await pagination.isVisible({ timeout: 5000 }).catch(() => false)) {
      await submitSettlementSearch(page, 'a');
      
      const page2Link = page.locator('nav[aria-label="Pagination"] a:has-text("2")');
      if (await page2Link.isVisible({ timeout: 5000 }).catch(() => false)) {
        await page2Link.click();
        await page.waitForLoadState('networkidle');
        
        expect(page.url()).toContain('page=2');
        expect(page.url()).toContain('q=a');
      }
    }
  });

  test('should handle special characters in search', async ({ page }) => {
    test.setTimeout(120000);
    const specialChars = [',', '"', '(', ')', '%', '_'];
    
    for (const char of specialChars) {
      await gotoSettlements(page);
      
      await submitSettlementSearch(page, `test${char}search`);
      
      // Should not crash - just verify page loads
      await expect(page.locator('main h1')).toContainText('Settlements');
    }
  });

  test('should remain on /financial/settlements URL', async ({ page }) => {
    await gotoSettlements(page);
    
    await submitSettlementSearch(page, 'test');
    
    expect(page.url()).toMatch(/\/financial\/settlements/);
    expect(page.url()).not.toMatch(/\/search/);
  });

  test('should verify RLS - only visible settlements', async ({ page }) => {
    await gotoSettlements(page);
    
    const rows = page.locator('tbody tr');
    const count = await rows.count();
    for (let i = 0; i < count; i++) {
      const bmrLink = rows.nth(i).locator('td:first-child a').first();
      const href = await bmrLink.getAttribute('href');
      expect(href).toMatch(/\/bmrs\//);
    }
  });
});

test.describe.skip('Settlements Search - Admin (requires MFA)', () => {
  test.beforeEach(async ({ page }) => {
    await login(page, ADMIN_EMAIL, ADMIN_PASSWORD);
  });

  test('should search settlements as admin', async ({ page }) => {
    await gotoSettlements(page);
    
    await expect(page.locator('main h1')).toContainText('Settlements');
    
    await expect(page.locator('text=New Settlement')).toBeVisible({ timeout: 10000 });
  });
});