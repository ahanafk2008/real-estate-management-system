// AUDIT-ONLY read-only probe #4: which payment is the true settlement payment
// on collision BMRs, and which payment id does the app surface?
import pg from 'pg';

const client = new pg.Client({
  host: '127.0.0.1', port: 54998, user: 'postgres',
  password: 'postgres', database: 'postgres',
});
const sql = (t, p) => client.query(t, p).then((r) => r.rows);

async function main() {
  await client.connect();
  const out = {};

  out.collisionBmrPayments = await sql(
    `select b.bmr_number, b.id as bmr_id, b.status as bmr_status,
            p.id as payment_id, p.amount, p.status, p.method, p.payment_date,
            p.receipt_number, p.transaction_reference, p.notes, p.created_at,
            (select count(*)::int from public.payment_allocations al
              where al.payment_id = p.id) as allocs,
            (select count(*)::int from public.payment_allocations al
              where al.payment_id = p.id and al.status='ACTIVE') as active_allocs,
            (select coalesce(sum(al.amount),0)::numeric(14,2) from public.payment_allocations al
              where al.payment_id = p.id) as alloc_sum
       from public.bmr_accounts b
       join public.payments p on p.bmr_id = b.id
      where b.id in (
        select a.entity_id from public.audit_logs a
         where a.entity_type='bmr_accounts' and a.action='STATUS_CHANGE'
           and a.summary='early settlement completed'
           and (select count(*) from public.payments p2
                 where p2.bmr_id = a.entity_id and p2.created_at = a.created_at) > 1)
      order by b.bmr_number, p.amount desc`
  );

  // Which payment did the app link to? filled in by the caller.
  console.log(JSON.stringify(out, null, 1));
  await client.end();
}
main().catch(async (e) => {
  console.error('PROBE ERROR', e.message);
  try { await client.end(); } catch {}
  process.exit(1);
});
