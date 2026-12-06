const { execSync } = require('child_process');
try {
  const out = execSync('docker inspect supabase_auth_real-estate-management-system --format "{{json .Config.Env}}"', { encoding: 'utf8' });
  const env = JSON.parse(out);
  const wanted = env.filter(e => e.startsWith('GOTRUE_EXTERNAL_GOOGLE') || e.startsWith('GOTRUE_SITE_URL') || e.startsWith('GOTRUE_URI_ALLOW') || e.startsWith('GOTRUE_EXTERNAL_REDIRECT') || e === 'GOTRUE_SITE_URL' || e.startsWith('API_EXTERNAL_URL'));
  console.log('--- filtered auth env (presence only, secrets masked) ---');
  for (const e of env) {
    if (e.startsWith('GOTRUE_EXTERNAL_GOOGLE_SECRET')) {
      const v = e.split('=').slice(1).join('=');
      console.log('GOTRUE_EXTERNAL_GOOGLE_SECRET :: ' + (v.length === 0 ? 'EMPTY len=0 *** ROOT CAUSE CANDIDATE ***' : 'SET len=' + v.length + ' [value withheld]'));
    } else if (e.startsWith('GOTRUE_EXTERNAL_GOOGLE_')) {
      console.log(e.split('=')[0] + ' :: ' + e.split('=').slice(1).join('=').slice(0,120));
    } else if (e.startsWith('GOTRUE_')) {
      // print non-secret GOTRUE keys truncated
      const idx = e.indexOf('=');
      const k = e.slice(0, idx);
      const val = e.slice(idx+1);
      if (/SECRET|KEY|TOKEN|PASSWORD/i.test(k)) {
        console.log(k + ' :: ' + (val.length===0?'EMPTY':'SET len='+val.length+' [withheld]'));
      } else {
        console.log(k + ' :: ' + val.slice(0,200));
      }
    }
  }
} catch (e) {
  console.log('inspect failed: ' + e.message);
}
