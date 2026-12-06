// Read-only inspection helper for the Trash mobile audit.
// usage: node tests/trash-mobile-audit/db.mjs <query-name>
import pg from 'pg';

const CS = process.env.SUPABASE_DB_URL || 'postgresql://postgres:postgres@127.0.0.1:54998/postgres';
const cmd = process.argv[2];
const client = new pg.Client({ connectionString: CS });
await client.connect();
try {
  if (cmd === 'trash') {
    const r = await client.query(
      `select entity_type, count(*)::int as n, min(deleted_at) as oldest, max(deleted_at) as newest
         from public.deleted_records where purged_at is null group by 1 order by 2 desc`
    );
    console.log('BY TYPE:', JSON.stringify(r.rows, null, 1));
    const t = await client.query(`select count(*)::int as n from public.deleted_records`);
    console.log('TOTAL (incl. purged):', t.rows[0].n);
    const rows = await client.query(
      `select id, entity_type, entity_id, deleted_by, deleted_at, purge_after,
              left(restore_payload::text, 220) as payload_head,
              length(restore_payload::text) as payload_len
         from public.deleted_records where purged_at is null order by deleted_at desc limit 30`
    );
    console.log('ROWS:', JSON.stringify(rows.rows, null, 1));
  } else if (cmd === 'seed') {
    // UI-only fixtures for the long-list menu probe. entity_id points at a
    // NON-existent row so restore/purge can never touch live data; every row is
    // tagged in restore_payload and removed by 'cleanup'.
    const n = Number(process.argv[3] || 24);
    let inserted = 0;
    for (let i = 0; i < n; i++) {
      const payload = JSON.stringify({
        id: `00000000-0000-4000-8000-cafe${String(i).padStart(8, '0')}`,
        full_name: `ZZZ-AUDIT probe record ${String(i + 1).padStart(2, '0')}`,
        nid: `AUDIT-NID-${i + 1}`,
        phone: `0199900${String(i).padStart(4, '0')}`,
      });
      const r = await client.query(
        `insert into public.deleted_records (entity_type, entity_id, restore_payload, deleted_at, deleted_by, purge_after, owner_id)
         values ('customers', $1, $2::jsonb, now(), $3, now() + interval '90 days', $3)
         returning id`,
        [`00000000-0000-4000-8000-cafe${String(i).padStart(8, '0')}`, payload, '00000000-0000-0000-0000-000000000001']
      );
      if (r.rowCount) inserted++;
    }
    console.log(JSON.stringify({ inserted }));
  } else if (cmd === 'cleanup') {
    const r = await client.query(
      `delete from public.deleted_records where restore_payload->>'full_name' like 'ZZZ-AUDIT probe record%'`
    );
    const left = await client.query(`select count(*)::int as n from public.deleted_records where purge_after > now() - interval '200 days'`);
    console.log(JSON.stringify({ deleted: r.rowCount, remaining: left.rows[0].n }));
  } else if (cmd === 'actors') {
    const r = await client.query(
      `select dr.deleted_by, p.full_name, count(*)::int as n
         from public.deleted_records dr left join public.profiles p on p.id = dr.deleted_by
        where dr.purged_at is null group by 1,2 order by 3 desc`
    );
    console.log(JSON.stringify(r.rows, null, 1));
  } else if (cmd === 'cols') {
    const r = await client.query(
      `select column_name, data_type from information_schema.columns
        where table_schema='public' and table_name='deleted_records' order by ordinal_position`
    );
    console.log(JSON.stringify(r.rows, null, 1));
  } else {
    console.log('unknown command');
  }
} catch (e) {
  console.error('ERROR:', e.message);
  process.exitCode = 1;
} finally {
  await client.end();
}