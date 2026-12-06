// S-03 READ-ONLY probe: resolve the ids used by the S-03 live verification.
import pg from 'pg';
const client = new pg.Client({
  host: '127.0.0.1', port: 54998, user: 'postgres', password: 'postgres', database: 'postgres',
});
const sql = (t, p) => client.query(t, p).then((r) => r.rows);

async function main() {
  await client.connect();

  // 1) A genuine ACTIVE settlement payment under the S-01 rule
  //    (receipt-less + bound to its settlement-completion audit instant).
  const active = await sql(`
    with ev as (
      select entity_id as bmr_id, created_at as ev_ts from public.audit_logs
       where entity_type='bmr_accounts' and action='STATUS_CHANGE'
         and summary='early settlement completed')
    select p.id, p.bmr_id, b.bmr_number, l.bmr_status,
           (select count(*)::int from public.payments q2
             where q2.receipt_number is null and q2.bmr_id = p.bmr_id
               and q2.created_at = p.created_at) as candidates
      from public.payments p
      join public.bmr_accounts b on b.id = p.bmr_id
      join public.v_bmr_ledger l on l.bmr_id = p.bmr_id
      join ev e on e.bmr_id = p.bmr_id and e.ev_ts = p.created_at
     where p.status = 'ACTIVE' and p.receipt_number is null
     order by b.bmr_number limit 5`);
  console.log('ACTIVE_SETTLEMENTS ' + JSON.stringify(active, null, 1));

  // 2) An ordinary receipted payment from the same BMR as the first one.
  if (active[0]) {
    const ord = await sql(
      `select p.id, p.receipt_number, p.status from public.payments p
        where p.bmr_id = $1 and p.id <> $2 and p.receipt_number is not null limit 3`,
      [active[0].bmr_id, active[0].id]
    );
    console.log('ORDINARY_SAME_BMR ' + JSON.stringify(ord, null, 1));
  }

  // 3) BMR 230's cancelled settlement payment (explicit id from the
  //    cancellation audit — S-02's pairing).
  const c230 = await sql(`
    select al.new_values::jsonb->>'settlement_payment_id' as payment_id, p.status
      from public.audit_logs al
      join public.bmr_accounts b on b.id = al.entity_id and b.bmr_number = 230
      left join public.payments p
        on p.id = (al.new_values::jsonb->>'settlement_payment_id')::uuid
     where al.summary = 'settlement cancelled - BMR reopened'
     order by al.created_at`);
  console.log('BMR230_CANCELLED ' + JSON.stringify(c230, null, 1));

  // 4) ACTIVE BMRs with a ledger (for the ?bmr= form regression).
  const bmrs = await sql(
    `select l.bmr_number, l.bmr_id, l.remaining from public.v_bmr_ledger l
      where l.bmr_status = 'ACTIVE' order by l.bmr_number limit 5`
  );
  console.log('ACTIVE_BMRS ' + JSON.stringify(bmrs, null, 1));

  await client.end();
}
main().catch(async (e) => { console.error('ERR', e.message); try { await client.end(); } catch {} process.exit(1); });
