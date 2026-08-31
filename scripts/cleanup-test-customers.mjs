import { createClient } from '@supabase/supabase-js';

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
const TAG = process.argv[2];
if (!url || !key || !TAG) { console.error('Missing env or TAG'); process.exit(1); }

const sb = createClient(url, key, { auth: { persistSession: false } });

async function main() {
  const { data: rows } = await sb.from('customers').select('id,full_name').ilike('full_name', `Test Customer %${TAG}`);
  if (!rows || rows.length === 0) { console.log('Nothing to clean'); return; }
  const ids = rows.map((r) => r.id);
  await sb.from('customer_phone_numbers').delete().in('customer_id', ids);
  await sb.from('customers').delete().in('id', ids);
  console.log(`Removed ${rows.length} test customers`);
}
main().catch((e) => { console.error(e); process.exit(2); });