// AUDIT-ONLY: debug dump of the inflated PDF content streams.
import fs from 'node:fs';
import zlib from 'node:zlib';
import path from 'node:path';
import { OUT } from './lib.mjs';

const file = path.join(OUT, process.argv[2] || 'statement-e1642ada.pdf');
const buf = fs.readFileSync(file);
const latin = buf.toString('latin1');
let idx = 0;
let n = 0;
while (n < 4) {
  const s = latin.indexOf('stream', idx);
  if (s < 0) break;
  let start = s + 6;
  if (latin[start] === '\r') start++;
  if (latin[start] === '\n') start++;
  const e = latin.indexOf('endstream', start);
  if (e < 0) break;
  const chunk = buf.subarray(start, e);
  let text;
  try { text = zlib.inflateSync(chunk).toString('latin1'); } catch { text = chunk.toString('latin1'); }
  console.log(`--- stream ${n} (${text.length} chars) ---`);
  console.log(text.slice(0, 700).replace(/\n/g, ' ⏎ '));
  idx = e + 9;
  n++;
}
