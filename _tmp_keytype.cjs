const fs = require('fs');
function loadEnv(p){ const env={}; const txt=fs.readFileSync(p,'utf8'); for(const line of txt.split(/\r?\n/)){ const t=line.trim(); if(!t||t.startsWith('#')||!t.includes('=')) continue; const i=t.indexOf('='); env[t.slice(0,i).trim()]=t.slice(i+1).trim(); } return env; }
const env = loadEnv('.env.local');
const anon = (env.NEXT_PUBLIC_SUPABASE_URL||'').trim ? '' : '';
const ANON = (env.NEXT_PUBLIC_SUPABASE_ANON_KEY||'').trim();
const SUPA = (env.NEXT_PUBLIC_SUPABASE_URL||'').trim();
console.log('ANON prefix:', JSON.stringify(ANON.slice(0,16)), 'len:', ANON.length);
console.log('SUPA:', SUPA);
const SVC = (env.SUPABASE_SERVICE_ROLE_KEY||'').trim();
console.log('SVC prefix:', JSON.stringify(SVC.slice(0,16)), 'len:', SVC.length);
// check NEXT_PUBLIC_APP_URL presence
console.log('NEXT_PUBLIC_APP_URL present:', !!env.NEXT_PUBLIC_APP_URL, env.NEXT_PUBLIC_APP_URL ? JSON.stringify(env.NEXT_PUBLIC_APP_URL.slice(0,40)) : '(absent - fallback to headers)');
