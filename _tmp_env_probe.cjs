const fs = require('fs');
function probe(p) {
  if (!fs.existsSync(p)) { console.log(p + ': MISSING'); return; }
  const lines = fs.readFileSync(p, 'utf8').split(/\r?\n/);
  for (const l of lines) {
    const m = l.match(/^\s*([A-Za-z0-9_]+)\s*=(.*)$/);
    if (m) {
      const name = m[1];
      let v = m[2].trim();
      // strip surrounding quotes for length check only
      if ((v.startsWith('"') && v.endsWith('"') && v.length >= 2) || (v.startsWith("'") && v.endsWith("'") && v.length >= 2)) {
        v = v.slice(1, -1);
      }
      const sensitive = /SECRET|KEY|TOKEN|COOKIE|PASSWORD/i.test(name);
      let status;
      if (v.length === 0) status = 'EMPTY len=0';
      else status = 'SET len=' + v.length;
      let extra = '';
      if (!sensitive && v.length > 0) {
        let disp = v;
        if (disp.length > 80) disp = disp.slice(0, 80) + '...';
        extra = ' val=' + disp;
      } else if (sensitive && v.length > 0) {
        extra = ' [value withheld]';
      }
      console.log(p + ' :: ' + name + ' :: ' + status + extra);
    }
  }
}
probe('.env.local');
probe('supabase/.env');
