const http = require('http');
const https = require('https');
const fs = require('fs');

function loadEnv(p) {
  const env = {};
  const txt = fs.readFileSync(p, 'utf8');
  for (const line of txt.split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('#') || !t.includes('=')) continue;
    const i = t.indexOf('=');
    env[t.slice(0,i).trim()] = t.slice(i+1).trim();
  }
  return env;
}
const env = loadEnv('.env.local');
const SUPA = (env.NEXT_PUBLIC_SUPABASE_URL || 'http://127.0.0.1:54999').trim();
const ANON = (env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '').trim();
console.log('SUPA base:', SUPA);
console.log('ANON present len:', ANON.length);

function getNoRedirect(url, headers={}) {
  return new Promise((resolve) => {
    const u = new URL(url);
    const lib = u.protocol === 'https:' ? https : http;
    const req = lib.request(url, { method: 'GET', headers }, (res) => {
      let body = '';
      res.on('data', c => body += c);
      res.on('end', () => resolve({ status: res.statusCode, location: res.headers.location || '', headers: res.headers, body: body.slice(0,2000) }));
    });
    req.on('error', (e) => resolve({ status: 0, location: '', error: String(e).slice(0,500), body: '' }));
    req.setTimeout(15000, () => { req.destroy(); resolve({ status: 0, location: '', error: 'timeout', body: '' }); });
    req.end();
  });
}

(async () => {
  // 1. settings endpoint - does google show enabled?
  console.log('\n=== 1. GET /auth/v1/settings ===');
  const r1 = await getNoRedirect(SUPA + '/auth/v1/settings', { apikey: ANON });
  console.log('status:', r1.status);
  console.log('body:', (r1.body||'').slice(0,3000));

  // 2. authorize with app callback redirect_to
  console.log('\n=== 2. GET /auth/v1/authorize?provider=google ===');
  const APP = 'http://localhost:3000';
  const redirectTo = APP + '/auth/callback';
  const pkce = '&code_challenge=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa&code_challenge_method=S256';
  const authUrl = SUPA + '/auth/v1/authorize?provider=google&redirect_to=' + encodeURIComponent(redirectTo) + pkce;
  console.log('request:', authUrl.replace(ANON,'<anon>'));
  const r2 = await getNoRedirect(authUrl, { apikey: ANON });
  console.log('hop1 status:', r2.status, 'location:', (r2.location||'').slice(0,800));
  console.log('hop1 body:', (r2.body||'').slice(0,2000));
  let st = r2.status, loc = r2.location;
  const chain = [[st, loc]];
  for (let i=0;i<4;i++) {
    if (![301,302,303,307,308].includes(st) || !loc) break;
    if (loc.includes('/auth/v1/authorize')) {
      const nxt = loc.startsWith('http') ? loc : SUPA + loc;
      console.log('following to:', nxt.slice(0,400));
      const r = await getNoRedirect(nxt, { apikey: ANON });
      st = r.status; loc = r.location;
      console.log('hop status:', st, 'location:', (loc||'').slice(0,1000));
      if (r.body) console.log('hop body:', r.body.slice(0,1000));
      chain.push([st, loc]);
    } else break;
  }
  console.log('\n--- chain summary ---');
  chain.forEach(([s,l],i)=> console.log('hop'+i, s, (l||'').slice(0,600)));
  if (loc && loc.includes('accounts.google.com')) {
    try {
      const gu = new URL(loc);
      console.log('\nGoogle authorize URL params:');
      console.log('  client_id:', (gu.searchParams.get('client_id')||'').slice(0,40)+'...');
      console.log('  redirect_uri:', gu.searchParams.get('redirect_uri'));
      console.log('  scope:', gu.searchParams.get('scope'));
      console.log('  state present:', !!gu.searchParams.get('state'));
      const ru = gu.searchParams.get('redirect_uri');
      console.log('  redirect_uri matches expected http://localhost:54999/auth/v1/callback ?', ru === 'http://localhost:54999/auth/v1/callback');
      console.log('  redirect_uri matches 127 variant ?', ru === 'http://127.0.0.1:54999/auth/v1/callback');
    } catch(e){ console.log('parse err', e.message); }
  } else {
    console.log('\nDID NOT REACH GOOGLE. Final status/body indicates failure step.');
  }

  // 3. bad redirect_to (not allow-listed) should fail - control test
  console.log('\n=== 3. control: authorize with disallowed redirect_to ===');
  const badUrl = SUPA + '/auth/v1/authorize?provider=google&redirect_to=' + encodeURIComponent('http://evil.example/callback') + pkce;
  const r3 = await getNoRedirect(badUrl, { apikey: ANON });
  console.log('status:', r3.status, 'location:', (r3.location||'').slice(0,400), 'body:', (r3.body||'').slice(0,1000));

  // 4. app reachability
  console.log('\n=== 4. app reachability ===');
  for (const u of ['http://localhost:3000/login', 'http://127.0.0.1:3000/login']) {
    const r = await getNoRedirect(u);
    console.log(u, '->', r.status, (r.location||'').slice(0,200), 'body-len:', (r.body||'').length, 'err:', r.error||'');
  }
})();
