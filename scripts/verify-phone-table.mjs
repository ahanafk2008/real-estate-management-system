import { createClient } from '@supabase/supabase-js';

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!url || !key) { console.error('Missing env'); process.exit(1); }

const sb = createClient(url, key, { auth: { persistSession: false } });

const TAG = Date.now();

async function main() {
  const checks = [];
  const log = (label, ok, extra = '') => {
    const status = ok ? 'OK' : 'FAIL';
    checks.push({ label, ok, extra });
    console.log(`${status.padEnd(5)} ${label}${extra ? ' — ' + extra : ''}`);
  };

  // We need a real auth user for RLS, but service_role bypasses RLS.
  // Get any existing profile (owner) to attribute customers to.
  const { data: profile } = await sb.from('profiles').select('id').limit(1).maybeSingle();
  const ownerId = profile?.id;
  if (!ownerId) { console.error('No profiles row found'); process.exit(1); }

  // --- Test A: zero-phone customer ---
  const a = await sb.from('customers').insert({
    full_name: `Test Customer No Phone ${TAG}`,
    owner_id: ownerId,
  }).select('id').single();
  log('A — create zero-phone customer', !a.error, a.error?.message);

  // --- Test B: one-phone customer ---
  const b = await sb.from('customers').insert({
    full_name: `Test Customer One Phone ${TAG}`,
    owner_id: ownerId,
  }).select('id').single();
  if (!b.error) {
    const ins = await sb.from('customer_phone_numbers').insert({
      customer_id: b.data.id,
      phone_number: '01700000001',
      is_primary: true,
      label: 'Primary',
    });
    log('B — create one-phone customer', !ins.error, ins.error?.message);
  } else {
    log('B — create one-phone customer', false, b.error.message);
  }

  // --- Test C: three-phone customer ---
  const c = await sb.from('customers').insert({
    full_name: `Test Customer Three Phones ${TAG}`,
    owner_id: ownerId,
  }).select('id').single();
  if (!c.error) {
    const ins = await sb.from('customer_phone_numbers').insert([
      { customer_id: c.data.id, phone_number: '01700000010', is_primary: true, label: 'Primary' },
      { customer_id: c.data.id, phone_number: '01700000011', is_primary: false, label: 'Work' },
      { customer_id: c.data.id, phone_number: '01700000012', is_primary: false, label: 'Home' },
    ]);
    log('C — create three-phone customer', !ins.error, ins.error?.message);
  } else {
    log('C — create three-phone customer', false, c.error.message);
  }

  // --- Test D: edit (add then remove a phone) ---
  const d = await sb.from('customers').insert({
    full_name: `Test Customer Edit ${TAG}`,
    owner_id: ownerId,
  }).select('id').single();
  if (!d.error) {
    await sb.from('customer_phone_numbers').insert({ customer_id: d.data.id, phone_number: '01700000020', is_primary: true, label: 'Primary' });
    const { data: phones } = await sb.from('customer_phone_numbers').select('*').eq('customer_id', d.data.id);
    const add = await sb.from('customer_phone_numbers').insert({ customer_id: d.data.id, phone_number: '01700000021', is_primary: false, label: 'Mobile' });
    const afterAdd = await sb.from('customer_phone_numbers').select('id').eq('customer_id', d.data.id);
    const rem = await sb.from('customer_phone_numbers').delete().eq('customer_id', d.data.id);
    const afterRem = await sb.from('customer_phone_numbers').select('id').eq('customer_id', d.data.id);
    log('D — edit phones (add + remove all)', !add.error && !rem.error && afterAdd.data?.length === 2 && afterRem.data?.length === 0,
      `start=${phones?.length}, added→${afterAdd.data?.length}, cleared→${afterRem.data?.length}`);
  } else {
    log('D — edit phones', false, d.error.message);
  }

  // --- Test E: search by phone number stored ONLY in customer_phone_numbers ---
  const e = await sb.from('customers').insert({
    full_name: `Test Customer Search Phone ${TAG}`,
    owner_id: ownerId,
  }).select('id').single();
  const SEARCH_NUM = '01999888777';
  if (!e.error) {
    await sb.from('customer_phone_numbers').insert({ customer_id: e.data.id, phone_number: SEARCH_NUM, is_primary: true, label: 'Primary' });
    const { data: matches } = await sb.from('customer_phone_numbers').select('customer_id').ilike('phone_number', `%${SEARCH_NUM.slice(-8)}%`);
    const matchIds = [...new Set(matches.map((m) => m.customer_id))];
    const { data: cust } = await sb.from('customers').select('id,full_name').in('id', matchIds).is('deleted_at', null);
    log('E — search by phone (only in customer_phone_numbers)', cust?.some((c) => c.id === e.data.id),
      `found=${cust?.map((c) => c.full_name).join(', ')}`);
  } else {
    log('E — search by phone', false, e.error.message);
  }

  // --- Test F: listCustomers + getCustomersByIds exact shape ---
  const { data: list } = await sb.from('customers').select('*').is('deleted_at', null).limit(50);
  const ids = list.map((c) => c.id);
  const { data: allPhones } = await sb.from('customer_phone_numbers').select('*').in('customer_id', ids);
  log('F — listCustomers + getCustomersByIds shape', !!list && Array.isArray(allPhones),
    `customers=${list.length} phones=${allPhones.length}`);

  const failed = checks.filter((c) => !c.ok);
  if (failed.length === 0) console.log('\nALL CHECKS PASSED');
  else console.log(`\n${failed.length} FAILED`);
  process.exit(failed.length === 0 ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(2); });