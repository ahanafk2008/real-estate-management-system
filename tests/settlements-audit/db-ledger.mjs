// AUDIT-ONLY: ledger/financial contract figures for settlement BMRs.
import pg from 'pg';

const client = new pg.Client({
  host: '127.0.0.1', port: 54998, user: 'postgres',
  password: 'postgres', database: 'postgres',
});
const sql = (t, p) => client.query(t, p).then((r) => r.rows);

async function main() {
  await client.connect();
  const rows = await sql(
    `select l.bmr_number, l.bmr_status, l.total_payable, l.total_paid, l.remaining,
            (select count(*)::int from public.payment_allocations pa
              where pa.bmr_id = l.bmr_id and pa.status = 'ACTIVE') as active_allocs,
            (select coalesce(sum(pa.amount),0)::numeric(14,2) from public.payment_allocations pa
              where pa.bmr_id = l.bmr_id and pa.status = 'ACTIVE') as active_alloc_sum,
            (select coalesce(sum(pa.amount),0)::numeric(14,2) from public.payment_allocations pa
              where pa.bmr_id = l.bmr_id and pa.status = 'REVERSED') as reversed_alloc_sum,
            (select coalesce(sum(r.amount),0)::numeric(14,2) from public.refunds r
              where r.bmr_id = l.bmr_id and r.status = 'ACTIVE') as active_refunds,
            (select coalesce(sum(rc.amount),0)::numeric(14,2) from public.registration_charges rc
              where rc.bmr_id = l.bmr_id and rc.status = 'ACTIVE'
                and rc.charge_type = 'ADJUSTMENT_DISCOUNT') as active_discounts,
            (select coalesce(sum(p.amount),0)::numeric(14,2) from public.payments p
              where p.bmr_id = l.bmr_id and p.status = 'ACTIVE') as active_payments_sum
       from public.v_bmr_ledger l
      where l.bmr_id in (
        select entity_id from public.audit_logs
         where entity_type='bmr_accounts' and action='STATUS_CHANGE'
           and summary='early settlement completed')
      order by l.bmr_number`
  );
  const fmt = (v) => Number(v).toLocaleString('en-US', { minimumFractionDigits: 2 });
  console.log('bmr | bmrStatus | payable | paid | remaining | allocSum | reversed | refunds | discounts | paySum | checks');
  for (const r of rows) {
    const checks = [];
    if (Number(r.total_paid) !== Number(r.active_alloc_sum)) checks.push('paid!=allocSum');
    const expectedRemaining = Number(r.total_payable) - Number(r.total_paid);
    if (Math.abs(expectedRemaining - Number(r.remaining)) > 0.005) checks.push('remaining!=payable-paid');
    if (r.bmr_status === 'COMPLETED' && Math.abs(Number(r.remaining)) > 0.005) checks.push('COMPLETED with remaining>0');
    if (Number(r.total_paid) > Number(r.total_payable) + 0.005) checks.push('paid>payable');
    console.log(
      `${r.bmr_number} | ${r.bmr_status} | ${fmt(r.total_payable)} | ${fmt(r.total_paid)} | ${fmt(r.remaining)} | ${fmt(r.active_alloc_sum)} | ${fmt(r.reversed_alloc_sum)} | ${fmt(r.active_refunds)} | ${fmt(r.active_discounts)} | ${fmt(r.active_payments_sum)} | ${checks.join(',') || 'ok'}`
    );
  }
  await client.end();
}
main().catch(async (e) => {
  console.error('PROBE ERROR', e.message);
  try { await client.end(); } catch {}
  process.exit(1);
});
