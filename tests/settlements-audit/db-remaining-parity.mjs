// AUDIT-ONLY: does the "New Settlement" prefilled total (ledger.remaining) equal
// the amount early_settlement requires (its own v_remaining) for every ACTIVE BMR?
import pg from 'pg';
const client = new pg.Client({
  host: '127.0.0.1', port: 54998, user: 'postgres', password: 'postgres', database: 'postgres',
});
const sql = (t, p) => client.query(t, p).then((r) => r.rows);
const n = (v) => Number(v);

async function main() {
  await client.connect();
  const rows = await sql(`
    with rpc as (
      select b.id as bmr_id, b.bmr_number,
        coalesce((select sum(booking_money_amount - booking_money_received)
                    from public.bmr_properties where bmr_id = b.id and status = 'ACTIVE'
                      and booking_money_received < booking_money_amount), 0)
      + coalesce((select sum(amount - paid_amount) from public.installments
                    where bmr_id = b.id and status = 'ACTIVE' and paid_amount < amount), 0)
      + coalesce((select sum(amount_due - paid_amount) from public.development_charges
                    where bmr_id = b.id and status = 'ACTIVE' and paid_amount < amount_due), 0)
      + coalesce((select sum(amount - paid_amount) from public.registration_charges
                    where bmr_id = b.id and status = 'ACTIVE'
                      and charge_type <> 'ADJUSTMENT_DISCOUNT' and paid_amount < amount), 0)
      - coalesce((select sum(amount) from public.registration_charges
                    where bmr_id = b.id and status = 'ACTIVE' and charge_type = 'ADJUSTMENT_DISCOUNT'), 0)
        as rpc_remaining
      from public.bmr_accounts b where b.status = 'ACTIVE'
    )
    select r.bmr_number, r.rpc_remaining, l.remaining as ledger_remaining,
           (r.rpc_remaining - l.remaining) as delta, l.total_payable, l.total_paid
      from rpc r join public.v_bmr_ledger l on l.bmr_id = r.bmr_id
     where abs(r.rpc_remaining - l.remaining) > 0.004
     order by abs(r.rpc_remaining - l.remaining) desc`);
  console.log('ACTIVE BMRs where ledger.remaining <> RPC v_remaining:', rows.length);
  for (const r of rows.slice(0, 20)) {
    console.log(`  BMR ${r.bmr_number} rpc=${r.rpc_remaining} ledger=${r.ledger_remaining} delta=${r.delta} payable=${r.total_payable} paid=${r.total_paid}`);
  }

  const totals = await sql(`select count(*)::int as active_bmrs from public.bmr_accounts where status = 'ACTIVE'`);
  console.log('ACTIVE BMR count:', totals[0].active_bmrs);

  // Sources of divergence: ACTIVE allocations whose target is not ACTIVE.
  const orphan = await sql(`
    select count(*)::int as n, coalesce(sum(pa.amount),0)::numeric(14,2) as sum
      from public.payment_allocations pa
     where pa.status = 'ACTIVE'
       and (
         (pa.allocation_type = 'INSTALLMENT' and exists (
            select 1 from public.installments t where t.id = pa.installment_id and t.status <> 'ACTIVE'))
      or (pa.allocation_type = 'DEV_CHARGE' and exists (
            select 1 from public.development_charges t where t.id = pa.development_charge_id and t.status <> 'ACTIVE'))
      or (pa.allocation_type = 'REG_CHARGE' and exists (
            select 1 from public.registration_charges t where t.id = pa.registration_charge_id and t.status <> 'ACTIVE'))
      or (pa.allocation_type = 'BOOKING' and exists (
            select 1 from public.bmr_properties t where t.id = pa.bmr_property_id and t.status <> 'ACTIVE'))
       )`);
  console.log('ACTIVE allocations pointing at non-ACTIVE targets:', JSON.stringify(orphan[0]));

  const discountActive = await sql(`
    select b.bmr_number, b.status as bmr_status, sum(rc.amount)::numeric(14,2) as discount
      from public.registration_charges rc join public.bmr_accounts b on b.id = rc.bmr_id
     where rc.status = 'ACTIVE' and rc.charge_type = 'ADJUSTMENT_DISCOUNT'
     group by b.bmr_number, b.status order by b.bmr_number`);
  console.log('BMRs with an ACTIVE ADJUSTMENT_DISCOUNT:', JSON.stringify(discountActive));
  await client.end();
}
main().catch(async (e) => { console.error('ERR', e.message); try { await client.end(); } catch {} process.exit(1); });
