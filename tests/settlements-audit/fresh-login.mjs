// AUDIT-ONLY: fresh session for the audit (writes _cookies.json in this folder).
import { chromium } from '@playwright/test';
import { login } from './lib.mjs';

const browser = await chromium.launch();
const cookies = await login(browser);
console.log('cookies:', cookies.map((c) => c.name).join(','));
await browser.close();
