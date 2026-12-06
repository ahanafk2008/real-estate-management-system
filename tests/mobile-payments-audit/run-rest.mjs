// Sequential runner for the remaining audit sweeps (one browser at a time).
// usage: node tests/mobile-payments-audit/run-rest.mjs [script ...]
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const list = process.argv.slice(2);
const scripts = list.length ? list : ['sweep-forms.mjs', 'sweep-interact.mjs', 'sweep-desktop.mjs'];
for (const s of scripts) {
  console.log(`== starting ${s} @ ${new Date().toISOString()}`);
  const r = spawnSync(process.execPath, [path.join(here, s)], { stdio: 'inherit', cwd: root });
  console.log(`== finished ${s} exit=${r.status} @ ${new Date().toISOString()}`);
}
console.log('== run-rest complete');
