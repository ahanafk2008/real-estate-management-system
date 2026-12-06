// AUDIT-ONLY read-only DB probe #2: ledger view shape + numeric limits.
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

  out.ledgerColumns = await sql(
    `select column_name, data_type from information_schema.columns
      where table_schema='public' and table_name='v_bmr_ledger' order by ordinal_position`
  );

  out.ledgerForSettlements = await sql(
    `select bmr_id, bmr_number, bmr_status, total_payable, total_paid
       from public.v_bmr_ledger
      where bmr_id in (
        select entity_id from public.audit_logs
         where entity_type='bmr_accounts' and action='STATUS_CHANGE'
           and summary='early settlement completed')
      order by bmr_number desc`
  );

  out.counts = await sql(
    `select (select count(*)::int from public.customers) customers,
            (select count(*)::int from public.bmr_accounts) bmrs,
            (select count(*)::int from public.payments) payments,
            (select count(*)::int from public.refunds) refunds,
            (select count(*)::int from public.audit_logs) audit_logs`
  );

  out.numericLimits = await sql(
    `select table_name, column_name, numeric_precision, numeric_scale
       from information_schema.columns
      where table_schema='public'
        and column_name in ('amount')
      order by table_name`
  );

  console.log(JSON.stringify(out, null, 1));
  await client.end();
}

main().catch(async (e) => {
  console.error('PROBE ERROR', e.message);
  try { await client.end(); } catch {}
  process.exit(1);
});
