// AUDIT-ONLY: inflate the generated settlement statements and dump their text.
import fs from 'node:fs';
import zlib from 'node:zlib';
import path from 'node:path';
import { OUT } from './lib.mjs';

function extractText(file) {
  const buf = fs.readFileSync(file);
  const latin = buf.toString('latin1');
  const parts = [];
  let idx = 0;
  while (true) {
    const s = latin.indexOf('stream', idx);
    if (s < 0) break;
    let start = s + 6;
    if (latin[start] === '\r') start++;
    if (latin[start] === '\n') start++;
    const e = latin.indexOf('endstream', start);
    if (e < 0) break;
    const chunk = buf.subarray(start, e);
    try {
      const out = zlib.inflateSync(chunk).toString('latin1');
      parts.push(out);
    } catch {
      parts.push(chunk.toString('latin1'));
    }
    idx = e + 9;
  }
  const all = parts.join('\n');
  const texts = [];
  const hex = (h) => Buffer.from(h.replace(/\s+/g, ''), 'hex').toString('latin1');
  const re = /<([0-9A-Fa-f\s]+)>\s*Tj/g;
  let m;
  while ((m = re.exec(all))) texts.push(hex(m[1]));
  return texts.join(' | ');
}

for (const f of ['statement-25737291.pdf', 'statement-e1642ada.pdf']) {
  const p = path.join(OUT, f);
  if (!fs.existsSync(p)) { console.log('missing', f); continue; }
  const text = extractText(p);
  console.log(`\n== ${f} ==`);
  console.log(text.slice(0, 1800));
}
