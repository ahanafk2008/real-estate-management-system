const http = require('http');
const https = require('https');
const fs = require('fs');
function loadEnv(p){ const env={}; const txt=fs.readFileSync(p,'utf8'); for(const line of txt.split(/\r?\n/)){ const t=line.trim(); if(!t||t.startsWith('#')||!t.includes('=')) continue; const i=t.indexOf('='); env[t.slice(0,i).trim()]=t.slice(i+1).trim(); } return env; }
const env = loadEnv('.env.local');
const SUPA=(env.NEXT_PUBLIC_SUPABASE_URL||'').trim();
const ANON=(env.NEXT_PUBLIC_SUPABASE_ANON_KEY||'').trim();
const SVC=(env.SUPABASE_SERVICE_ROLE_KEY||'').trim();
console.log('SUPA:', SUPA, 'anonLen:', ANON.length, 'svcLen:', SVC.length);
function req(method, url, key, data) {
  return new Promise((resolve)=>{
    const u=new URL(url); const lib=u.protocol==='https:'?https:http;
    const body = data?JSON.stringify(data):null;
    const r=lib.request(url,{method, headers:{apikey:key, Authorization:'Bearer '+key, 'Content-Type':'application/json'}},(res)=>{
      let b=''; res.on('data',c=>b+=c); res.on('end',()=>{ let j=null; try{j=b?JSON.parse(b):{}}catch{j={raw:b.slice(0,1000)}}; resolve({status:res.statusCode, body:j}); });
    });
    r.on('error',e=>resolve({status:0, body:{error:String(e).slice(0,300)}})); r.setTimeout(15000,()=>{r.destroy(); resolve({status:0, body:{error:'timeout'}})});
    if(body) r.write(body); r.end();
  });
}
(async()=>{
  console.log('\n=== A. email/password sign-in control ===');
  // use seed dev account? check seed file for emails without printing secrets
  // try admin API list count only
  const r = await req('GET', SUPA+'/auth/v1/admin/users?page=1&per_page=5', SVC);
  console.log('admin list status:', r.status);
  if (r.status===200) {
    const users = r.body.users||[];
    console.log('total:', r.body.total, 'count:', users.length);
    users.forEach(u=> console.log(' -', (u.email||'').replace(/(^.).*(@.*)/,'$1***$2'), '| provider:', (u.identities||[]).map(i=>i.provider).join(','), '| confirmed:', u.email_confirmed_at?'yes':'no', '| created:', u.created_at));
  } else console.log(JSON.stringify(r.body).slice(0,800));
  console.log('\n=== B. auth health ===');
  const h = await req('GET', SUPA+'/auth/v1/health', ANON);
  console.log('health:', h.status, JSON.stringify(h.body).slice(0,300));
  console.log('\n=== C. recent gotrue logs (errors) ===');
  const {execSync}=require('child_process');
  try {
    const logs = execSync('docker logs supabase_auth_real-estate-management-system --tail 200 2>&1', {encoding:'utf8', maxBuffer:1024*1024});
    const lines = logs.split('\n').filter(l=>/error|fail|denied|invalid|unauthor/i.test(l)).slice(-20);
    console.log(lines.length? lines.join('\n').slice(0,4000) : '(no error lines in last 200)');
  } catch(e){ console.log('log read failed', e.message.slice(0,200)); }
})();
