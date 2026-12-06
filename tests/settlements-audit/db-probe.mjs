// AUDIT-ONLY read-only DB probe for the Settlements forensic audit.
// Connects to the local Supabase Postgres (supabase/config.toml [db] port) and
// runs SELECT-only statements. No writes, no DDL.
import pg from 'pg';

const client = new pg.Client({
  host: '127.0.0.1',
  port: 54998,
  user: 'postgres',
  password: 'postgres',
  database: 'postgres',
});

const sql = (text, params) => client.query(text, params).then((r) => r.rows);

async function main() {
  await client.connect();
  const out = {};

  out.settlementAudits = await sql(
    `select count(*)::int as n from public.audit_logs
      where entity_type = 'bmr_accounts' and action = 'STATUS_CHANGE'
        and summary = 'early settlement completed'`
  );
  out.cancelAudits = await sql(
    `select count(*)::int as n from public.audit_logs
      where entity_type = 'bmr_accounts' and action = 'STATUS_CHANGE'
        and summary = 'settlement cancelled - BMR reopened'`
  );

  // The identity pairing the repository relies on: audit.created_at = payment.created_at.
  out.identity = await sql(
    `select a.entity_id as bmr_id, p.id as payment_id, p.status as payment_status,
            p.amount, p.payment_date, p.created_at, b.bmr_number, b.status as bmr_status,
            (select count(*)::int from public.payments ap
              where ap.bmr_id = a.entity_id and ap.created_at = a.created_at) as payments_same_ts
       from public.audit_logs a
       left join public.payments p on p.bmr_id = a.entity_id and p.created_at = a.created_at
       left join public.bmr_accounts b on b.id = a.entity_id
      where a.entity_type = 'bmr_accounts' and a.action = 'STATUS_CHANGE'
        and a.summary = 'early settlement completed'
      order by a.created_at desc`
  );

  out.duplicateAuditsPerBmr = await sql(
    `select entity_id, count(*)::int as n from public.audit_logs
      where entity_type = 'bmr_accounts' and action = 'STATUS_CHANGE'
        and summary = 'early settlement completed'
      group by entity_id having count(*) > 1`
  );

  out.unpairedAudits = await sql(
    `select a.entity_id, a.created_at from public.audit_logs a
      where a.entity_type = 'bmr_accounts' and a.action = 'STATUS_CHANGE'
        and a.summary = 'early settlement completed'
        and not exists (select 1 from public.payments p
                         where p.bmr_id = a.entity_id and p.created_at = a.created_at)`
  );

  out.allocationStatuses = await sql(
    `select p.id as payment_id, p.status as payment_status,
            count(*)::int as allocs,
            count(*) filter (where al.status = 'REVERSED')::int as reversed,
            count(*) filter (where al.status = 'ACTIVE')::int as active,
            sum(al.amount) filter (where al.status = 'ACTIVE')::numeric(14,2) as active_sum,
            sum(al.amount)::numeric(14,2) as all_sum,
            p.amount
       from public.payments p
       join public.payment_allocations al on al.payment_id = p.id
      where exists (select 1 from public.audit_logs a
                     where a.entity_type='bmr_accounts' and a.action='STATUS_CHANGE'
                       and a.summary='early settlement completed'
                       and a.entity_id = p.bmr_id and a.created_at = p.created_at)
      group by p.id, p.status, p.amount
      order by p.created_at desc`
  );

  out.refundsOnSettlementPayments = await sql(
    `select r.id as refund_id, r.payment_id, r.amount, r.status, r.refund_date,
            p.bmr_id, b.bmr_number
       from public.refunds r
       join public.payments p on p.id = r.payment_id
       join public.bmr_accounts b on b.id = p.bmr_id
      where exists (select 1 from public.audit_logs a
                     where a.entity_type='bmr_accounts' and a.action='STATUS_CHANGE'
                       and a.summary='early settlement completed'
                       and a.entity_id = p.bmr_id and a.created_at = p.created_at)
      order by r.created_at desc`
  );

  console.log(JSON.stringify(out, null, 1));
  await client.end();
}

main().catch(async (e) => {
  console.error('PROBE ERROR', e.message);
  try { await client.end(); } catch {}
  process.exit(1);
});
