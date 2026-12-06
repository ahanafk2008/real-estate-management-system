// AUDIT-ONLY read-only probe #3: settlement-identity collision forensics.
import pg from 'pg';

const client = new pg.Client({
  host: '127.0.0.1', port: 54998, user: 'postgres',
  password: 'postgres', database: 'postgres',
});
const sql = (t, p) => client.query(t, p).then((r) => r.rows);

async function main() {
  await client.connect();
  const out = {};

  // Settlement audits with the count of payments sharing their timestamp.
  out.auditTsCollisions = await sql(
    `select a.entity_id, a.created_at,
            (select count(*)::int from public.payments p
              where p.bmr_id = a.entity_id and p.created_at = a.created_at) as payments_at_ts
       from public.audit_logs a
      where a.entity_type='bmr_accounts' and a.action='STATUS_CHANGE'
        and a.summary='early settlement completed'
      order by payments_at_ts desc, a.created_at desc`
  );

  // For colliding audit rows: every payment at that timestamp + status + allocs.
  out.collisionPayments = await sql(
    `select b.bmr_number, a.created_at, p.id as payment_id, p.amount, p.status,
            p.notes, p.method, p.payment_date,
            (select count(*)::int from public.payment_allocations al where al.payment_id = p.id) as allocs,
            (select count(*)::int from public.payment_allocations al
              where al.payment_id = p.id and al.status='ACTIVE') as active_allocs,
            (select count(*)::int from public.refunds r where r.payment_id = p.id) as refunds
       from public.audit_logs a
       join public.payments p on p.bmr_id = a.entity_id and p.created_at = a.created_at
       join public.bmr_accounts b on b.id = a.entity_id
      where a.entity_type='bmr_accounts' and a.action='STATUS_CHANGE'
        and a.summary='early settlement completed'
        and (select count(*) from public.payments p2
              where p2.bmr_id = a.entity_id and p2.created_at = a.created_at) > 1
      order by b.bmr_number, p.created_at, p.amount desc`
  );

  // Distinct created_at count per settlement BMR.
  out.collisionBmrs = await sql(
    `select b.bmr_number, b.id as bmr_id, b.status as bmr_status,
            count(distinct p.created_at)::int as distinct_ts,
            count(*)::int as payments
       from public.bmr_accounts b
       join public.payments p on p.bmr_id = b.id
      where b.id in (select entity_id from public.audit_logs
                      where entity_type='bmr_accounts' and action='STATUS_CHANGE'
                        and summary='early settlement completed')
      group by b.bmr_number, b.id, b.status
      order by b.bmr_number`
  );

  console.log(JSON.stringify(out, null, 1));
  await client.end();
}
main().catch(async (e) => {
  console.error('PROBE ERROR', e.message);
  try { await client.end(); } catch {}
  process.exit(1);
});
