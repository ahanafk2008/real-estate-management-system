// Inspect the Turbopack client chunk that carries the settlement PDF server action.
const url = process.argv[2] || 'http://localhost:3000/_next/static/chunks/_1luvfi7._.js';
const r = await fetch(url);
const body = await r.text();
console.log('chunk bytes:', body.length);
const idx = body.indexOf('settlementPdfAction');
console.log('first occurrence at:', idx);
const window = body.slice(Math.max(0, idx - 700), idx + 700);
console.log('--- context ---');
console.log(window.replace(/\\n/g, '\n'));
const ids = [...body.matchAll(/createServerReference\("([0-9a-f]{20,})"/g)].map((m) => m[1]);
console.log('--- createServerReference ids (in order) ---');
console.log(JSON.stringify([...new Set(ids)]));
