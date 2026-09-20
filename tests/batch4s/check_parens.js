// check_parens.js - report the first SQL paren/quote imbalance in the Batch 4S
// isolation suite (comments, dollar-quotes and '' escapes are handled).
const fs = require('fs');
const file = process.argv[2];
const src = fs.readFileSync(file, 'utf8');
let i = 0, line = 1, depth = 0;
let inS = false, inDq = false, dq = null, inLine = false, inBlock = false;
let startLine = 1;
while (i < src.length) {
  const c = src[i], n = src[i + 1];
  if (c === '\n') { line++; i++; if (inLine) inLine = false; continue; }
  if (inLine) { i++; continue; }
  if (inBlock) { if (c === '*' && n === '/') { inBlock = false; i += 2; continue; } i++; continue; }
  if (inDq) {
    if (c === '$' && src.startsWith(dq, i)) { i += dq.length; inDq = false; dq = null; continue; }
    i++; continue;
  }
  if (inS) {
    if (c === "'" && n === "'") { i += 2; continue; }
    if (c === "'") { inS = false; i++; continue; }
    i++; continue;
  }
  if (c === '-' && n === '-') { inLine = true; i += 2; continue; }
  if (c === '/' && n === '*') { inBlock = true; i += 2; continue; }
  if (c === "'") { inS = true; i++; continue; }
  if (c === '$') {
    const m = /^\$[A-Za-z_]*\$/.exec(src.slice(i));
    if (m) { dq = m[0]; inDq = true; i += m[0].length; continue; }
  }
  if (c === '(') { if (depth === 0) startLine = line; depth++; }
  if (c === ')') {
    depth--;
    if (depth < 0) { console.log(`EXTRA ')' at line ${line}`); process.exit(0); }
  }
  i++;
}
console.log(`final depth=${depth}${depth ? ` (opened at line ${startLine})` : ''}, inString=${inS}, inDollar=${inDq}`);