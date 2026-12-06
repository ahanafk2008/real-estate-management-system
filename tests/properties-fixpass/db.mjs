// Read-only inspection + targeted revert helper for the fix-pass verification.
// usage: node tests/properties-fixpass/db.mjs <query-name> [args...]
import pg from 'pg';

const CS = process.env.SUPABASE_DB_URL || 'postgresql://postgres:postgres@127.0.0.1:54998/postgres';
const cmd = process.argv[2];
const client = new pg.Client({ connectionString: CS });
await client.connect();
try {
  if (cmd === 'find-demo') {
    const r = await client.query(
      `select p.id, p.plot_number, p.status, p.created_at, p.deleted_at, pr.name as project, pr.status as project_status
         from properties p left join projects pr on pr.id = p.project_id
        where p.plot_number ilike 'DEMO-112%' order by p.created_at desc`
    );
    console.log(JSON.stringify(r.rows, null, 1));
  } else if (cmd === 'refs') {
    const id = process.argv[3];
    const cols = await client.query(
      `select table_name, column_name from information_schema.columns
        where table_schema='public'
          and (column_name in ('property_id','entity_id','record_id') or column_name like '%property%')`
    );
    for (const { table_name, column_name } of cols.rows) {
      try {
        const r = await client.query(`select count(*)::int as n from "${table_name}" where "${column_name}" = $1`, [id]);
        if (r.rows[0].n > 0) console.log(`${table_name}.${column_name}: ${r.rows[0].n} row(s)`);
      } catch (e) { console.log(`${table_name}.${column_name}: ${e.message}`); }
    }
    // text-level sweep of log-ish tables
    for (const t of ['audit_logs', 'activity_entries', 'record_activity']) {
      try {
        const r = await client.query(`select count(*)::int as n from "${t}" where "${t}"::text like '%' || $1 || '%'`, [id]);
        if (r.rows[0].n > 0) console.log(`${t} (text match): ${r.rows[0].n} row(s)`);
      } catch (e) { /* table may not exist */ }
    }
  } else if (cmd === 'restore-notes') {
    const r = await client.query(`update properties set notes = $2 where id = $1 returning plot_number, notes`, [process.argv[3], process.argv[4]]);
    console.log(JSON.stringify(r.rows));
  } else if (cmd === 'audit-schema') {
    const r = await client.query(`select column_name, data_type from information_schema.columns where table_schema='public' and table_name='audit_logs' order by ordinal_position`);
    console.log(JSON.stringify(r.rows, null, 1));
  } else if (cmd === 'audit-list') {
    const r = await client.query(
      `select * from audit_logs where entity_id = $1 order by created_at desc limit 12`, [process.argv[3]]
    );
    console.log(JSON.stringify(r.rows, null, 1));
  } else if (cmd === 'audit-prune') {
    // revert: drop audit rows created for a fixture at/after the given timestamp
    const r = await client.query(`delete from audit_logs where entity_id = $1 and created_at >= $2`, [process.argv[3], process.argv[4]]);
    console.log(JSON.stringify({ deletedAuditRows: r.rowCount }));
  } else if (cmd === 'tables') {
    const r = await client.query(`select table_name from information_schema.tables where table_schema='public' order by 1`);
    console.log(r.rows.map((x) => x.table_name).join(', '));
  } else if (cmd === 'rm') {
    // targeted revert: delete a row created by this verification run
    const [table, idCol, id] = [process.argv[3], process.argv[4], process.argv[5]];
    const r = await client.query(`delete from "${table}" where "${idCol}" = $1`, [id]);
    console.log(JSON.stringify({ table, deleted: r.rowCount }));
  } else if (cmd === 'delete-demo-stray') {
    const id = process.argv[3];
    await client.query('begin');
    const audit = await client.query('delete from audit_logs where entity_id = $1', [id]);
    const prop = await client.query('delete from properties where id = $1 and plot_number ilike $2', [id, process.argv[4] ?? '%']);
    await client.query('commit');
    console.log(JSON.stringify({ deletedAuditRows: audit.rowCount, deletedProperties: prop.rowCount }));
  } else {
    console.log('unknown command');
  }
} catch (e) {
  console.error('ERROR:', e.message);
  process.exitCode = 1;
} finally {
  await client.end();
}
