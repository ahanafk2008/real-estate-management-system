import pg from "pg";
const c = new pg.Client({ host: "127.0.0.1", port: 54998, user: "postgres", password: "postgres", database: "postgres" });
await c.connect();
const t = await c.query("select table_name from information_schema.tables where table_schema=$1 and (table_name ilike $2 or table_name ilike $3 or table_name ilike $4 or table_name ilike $5) order by table_name", ["public", "%bmr%", "%charge%", "%refund%", "%alloc%"]);
console.log("TABLES:", t.rows.map((r) => r.table_name).join(", "));
for (const id of ["34cb76b8-a669-4f73-b002-288fe0d2cc4d", "9f76d277-531c-41b3-8eb8-5fc21c06a8cb"]) {
  const v = await c.query("select * from public.v_bmr_ledger where bmr_id=$1", [id]).catch((e) => e.message);
  console.log("VIEW", id, JSON.stringify(v.rows ?? v));
}
await c.end();
