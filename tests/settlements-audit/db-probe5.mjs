// AUDIT-ONLY: settlement-identity resolution vs DB truth (active + cancelled).
import pg from 'pg';

const client = new pg.Client({
  host: '127.0.0.1', port: 54998, user: 'postgres',
  password: 'postgres', database: 'postgres',
});
const sql = (t, p) => client.query(t, p).then((r) => r.rows);

async function main() {
  await client.connect();

  // Every settlement-completion audit row + the payments sharing its timestamp.
  const audits = await sql(
    `select a.id as audit_id, a.entity_id as bmr_id, a.created_at, b.bmr_number,
            b.status as bmr_status
       from public.audit_logs a
       join public.bmr_accounts b on b.id = a.entity_id
      where a.entity_type='bmr_accounts' and a.action='STATUS_CHANGE'
        and a.summary='early settlement completed'
      order by a.created_at desc`
  );

  const payments = await sql(
    `select p.id, p.bmr_id, p.created_at, p.amount, p.status, p.notes
       from public.payments p
      where p.bmr_id in (select distinct entity_id from public.audit_logs
                          where entity_type='bmr_accounts' and action='STATUS_CHANGE'
                            and summary='early settlement completed')`
  );

  const cancelAudits = await sql(
    `select entity_id as bmr_id, created_at from public.audit_logs
      where entity_type='bmr_accounts' and action='STATUS_CHANGE'
        and summary='settlement cancelled - BMR reopened'
      order by created_at desc`
  );

  const map = new Map();
  for (const p of payments) map.set(`${p.bmr_id}|${p.created_at.toISOString()}`, p);
  // Last-wins is what `new Map(rows.map(...))` does; report duplicates per key.
  const dupes = new Map();
  for (const p of payments) {
    const k = `${p.bmr_id}|${p.created_at.toISOString()}`;
    dupes.set(k, (dupes.get(k) || 0) + 1);
  }

  const rows = [];
  for (const a of audits) {
    const key = `${a.bmr_id}|${a.created_at.toISOString()}`;
    const resolved = map.get(key) || null;
    const atTs = payments.filter(
      (p) => p.bmr_id === a.bmr_id && p.created_at.toISOString() === a.created_at.toISOString()
    );
    const trueSettlement = atTs.length === 1
      ? atTs[0]
      : atTs.find((p) => (p.notes || '').startsWith('DEMO: ')) || null;
    rows.push({
      bmr: a.bmr_number,
      bmrStatus: a.bmr_status,
      ts: a.created_at.toISOString(),
      atTs: atTs.length,
      resolvedId: resolved ? resolved.id : null,
      resolvedStatus: resolved ? resolved.status : null,
      resolvedAmount: resolved ? resolved.amount : null,
      resolvedIsTrue: resolved && trueSettlement ? resolved.id === trueSettlement.id : null,
      trueId: trueSettlement ? trueSettlement.id : null,
      trueStatus: trueSettlement ? trueSettlement.status : null,
      anyCancelledAtTs: atTs.some((p) => p.status === 'CANCELLED'),
    });
  }

  const appActive = rows.filter((r) => r.resolvedStatus === 'ACTIVE');
  const appCancelled = rows.filter((r) => r.resolvedStatus === 'CANCELLED');
  const trueCancelled = rows.filter((r) => r.anyCancelledAtTs);

  console.log('audits', rows.length, '| cancelAudits', cancelAudits.length);
  console.log('app active rows (audit-level):', appActive.length,
    '| app cancelled rows (audit-level):', appCancelled.length,
    '| audits with a CANCELLED payment at ts:', trueCancelled.length);
  console.log('resolve mismatches (resolved !== true settlement payment):',
    rows.filter((r) => r.resolvedIsTrue === false).length);
  for (const r of rows.filter((r) => r.resolvedIsTrue === false)) {
    console.log('  MISMATCH bmr', r.bmr, 'ts', r.ts, 'atTs', r.atTs,
      'resolved', r.resolvedId?.slice(0, 8), r.resolvedStatus, r.resolvedAmount,
      '| true', r.trueId?.slice(0, 8), r.trueStatus);
  }
  console.log('--- cancelled-related audits ---');
  for (const r of rows.filter((r) => r.anyCancelledAtTs)) {
    console.log(`  bmr ${r.bmr} bmrStatus=${r.bmrStatus} atTs=${r.atTs} resolved=${r.resolvedStatus}(${String(r.resolvedAmount)}) true=${r.trueStatus} isTrue=${r.resolvedIsTrue}`);
  }
  console.log('--- cancel audits (bmr / ts) ---');
  const bmrNum = new Map(rows.map((r) => [r.bmr, r]));
  const cancelledBmrs = await sql(
    `select id, bmr_number, status from public.bmr_accounts
      where id in (select distinct entity_id from public.audit_logs
                    where entity_type='bmr_accounts' and action='STATUS_CHANGE'
                      and summary='settlement cancelled - BMR reopened')`
  );
  for (const c of cancelledBmrs) console.log('  ', c.bmr_number, c.status);
  console.log('distinct BMRs with a cancel audit:', cancelledBmrs.length);

  await client.end();
}

main().catch(async (e) => {
  console.error('PROBE ERROR', e.message);
  try { await client.end(); } catch {}
  process.exit(1);
});
