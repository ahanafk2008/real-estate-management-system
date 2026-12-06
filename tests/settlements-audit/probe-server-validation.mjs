// AUDIT-ONLY: server-side validation probes via the canonical RPCs using the
// signed-in user's own access token (same call the app's server action makes).
// Every case below MUST be rejected; counts are compared before/after to prove
// no financial mutation happened.
import fs from 'node:fs';
import pg from 'pg';
import { OUT, ROOT } from './lib.mjs';

const SUPA = 'http://127.0.0.1:54999';
const client = new pg.Client({
  host: '127.0.0.1', port: 54998, user: 'postgres', password: 'postgres', database: 'postgres',
});
const sql = (t, p) => client.query(t, p).then((r) => r.rows);

function accessToken() {
  for (const f of [`${OUT}\\_cookies.json`, `${ROOT}\\tests\\mobile-dev-charges-audit\\_cookies.json`]) {
    try {
      const cookies = JSON.parse(fs.readFileSync(f, 'utf8'));
      const c = cookies.find((x) => x.name.startsWith('sb-') && x.name.endsWith('auth-token'));
      if (!c) continue;
      let v = decodeURIComponent(c.value);
      if (v.startsWith('base64-')) v = Buffer.from(v.slice(7), 'base64').toString('utf8');
      const session = JSON.parse(v);
      if (session.access_token) return { token: session.access_token, user: session.user?.id, file: f };
    } catch {}
  }
  return null;
}

async function rpc(name, body, token) {
  const res = await fetch(`${SUPA}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: { apikey: token, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text.slice(0, 300) };
}

const ACTIVE_BMR_218 = '7a8ec0e3-730e-49c0-bc7a-8b5ed85a48ce'; // BMR 218, ACTIVE, remaining 122899.88
const COMPLETED_BMR_307 = 'bef203ed-190c-46f3-a98c-752b4498d91f'; // BMR 307, COMPLETED (settled)

async function snapshot(label) {
  const r = await sql(
    `select (select count(*)::int from public.payments) payments,
            (select count(*)::int from public.payment_allocations) allocs,
            (select count(*)::int from public.audit_logs) audits,
            (select count(*)::int from public.refunds) refunds`
  );
  console.log(label, JSON.stringify(r[0]));
  return r[0];
}

async function main() {
  await client.connect();
  const auth = accessToken();
  console.log('auth session:', JSON.stringify(auth));
  const before = await snapshot('BEFORE');

  const cases = [
    ['amount mismatch (1.00 vs remaining 122899.88)', 'early_settlement', {
      p_bmr_id: ACTIVE_BMR_218, p_amount: 1, p_payment_date: '2026-09-29', p_method: 'CASH', p_actor_id: auth.user }],
    ['one paisa short (122899.87 vs 122899.88)', 'early_settlement', {
      p_bmr_id: ACTIVE_BMR_218, p_amount: 122899.87, p_payment_date: '2026-09-29', p_method: 'CASH', p_actor_id: auth.user }],
    ['amount = remaining+1 (excess)', 'early_settlement', {
      p_bmr_id: ACTIVE_BMR_218, p_amount: 122900.88, p_payment_date: '2026-09-29', p_method: 'CASH', p_actor_id: auth.user }],
    ['amount negative', 'early_settlement', {
      p_bmr_id: ACTIVE_BMR_218, p_amount: -100, p_payment_date: '2026-09-29', p_method: 'CASH', p_actor_id: auth.user }],
    ['amount zero', 'early_settlement', {
      p_bmr_id: ACTIVE_BMR_218, p_amount: 0, p_payment_date: '2026-09-29', p_method: 'CASH', p_actor_id: auth.user }],
    ['non-ACTIVE BMR (COMPLETED 307) with its own settled amount', 'early_settlement', {
      p_bmr_id: COMPLETED_BMR_307, p_amount: 32000, p_payment_date: '2026-09-29', p_method: 'CASH', p_actor_id: auth.user }],
    ['non-existent BMR', 'early_settlement', {
      p_bmr_id: '00000000-0000-0000-0000-000000000000', p_amount: 100, p_payment_date: '2026-09-29', p_method: 'CASH', p_actor_id: auth.user }],
    ['cancel_settlement without ADMIN (actor = self)', 'cancel_settlement', {
      p_bmr_id: COMPLETED_BMR_307, p_reason: 'audit-probe (must be rejected)', p_actor_id: auth.user, p_payment_id: null }],
    ['cancel_settlement on a BMR that has no active settlement', 'cancel_settlement', {
      p_bmr_id: ACTIVE_BMR_218, p_reason: 'audit-probe (must be rejected)', p_actor_id: auth.user, p_payment_id: null }],
  ];
  for (const [label, fn, body] of cases) {
    const r = await rpc(fn, body, auth.token);
    console.log(`CASE ${label} -> HTTP ${r.status} ${r.body.replace(/\s+/g, ' ')}`);
  }

  const after = await snapshot('AFTER ');
  const same = JSON.stringify(before) === JSON.stringify(after);
  console.log('NO MUTATION (counts identical):', same);
  await client.end();
}
main().catch(async (e) => { console.error('ERR', e.message); try { await client.end(); } catch {} process.exit(1); });
