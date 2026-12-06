// Bootstrap: login once, save cookies for reuse by chunked runners.
import { chromium } from 'playwright';
import fs from 'node:fs';
import { login, OUT } from './lib.mjs';
import path from 'node:path';
const browser = await chromium.launch();
const cookies = await login(browser);
fs.writeFileSync(path.join(OUT, 'auth-cookies.json'), JSON.stringify(cookies));
console.log(JSON.stringify({ saved: cookies.length }));
await browser.close();
