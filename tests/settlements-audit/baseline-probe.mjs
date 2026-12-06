import pg from "pg";
const c = new pg.Client({ host: "127.0.0.1", port: 54998, user: "postgres", password: "postgres", database: "postgres" });
await c.connect();
const ids = { "devcharges/reg 34cb76b8": "34cb76b8-a669-4f73-b002-288fe0d2cc4d", "refunds 9f76d277": "9f76d277-531c-41b3-8eb8-5fc21c06a8cb" };
for (const [k, id] of Object.entries(ids)) {
  const b = await c.query("select bmr_number, status from public.bmrs where id = $1", [id]);
  const dc = await c.query("select count(*)::int n from public.development_charges where bmr_id = $1", [id]).catch((e) => ({ rows: [{ n: "ERR " + e.message }] }));
  const rc = await c.query("select count(*)::int n from public.registration_charges where bmr_id = $1", [id]).catch(() => ({ rows: [{ n: "n/a" }] }));
  const rf = await c.query("select count(*)::int n from public.refunds where bmr_id = $1", [id]).catch(() => ({ rows: [{ n: "n/a" }] }));
  console.log(k, JSON.stringify(b.rows), "devCharges=" + dc.rows[0].n, "regCharges=" + rc.rows[0].n, "refunds=" + rf.rows[0].n);
}
await c.end();
