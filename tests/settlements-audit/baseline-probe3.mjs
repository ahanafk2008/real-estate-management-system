import pg from "pg";
const c = new pg.Client({ host: "127.0.0.1", port: 54998, user: "postgres", password: "postgres", database: "postgres" });
await c.connect();
const q = async (sql, p) => (await c.query(sql, p).catch((e) => ({ rows: [{ err: e.message }] }))).rows;
console.log("refunds@240", JSON.stringify(await q("select status, count(*)::int n from public.refunds where bmr_id=$1 group by status", ["9f76d277-531c-41b3-8eb8-5fc21c06a8cb"])));
console.log("devcharges@313", JSON.stringify(await q("select count(*)::int n from public.development_charges where bmr_id=$1", ["34cb76b8-a669-4f73-b002-288fe0d2cc4d"])));
console.log("regcharges@313", JSON.stringify(await q("select count(*)::int n from public.registration_charges where bmr_id=$1", ["34cb76b8-a669-4f73-b002-288fe0d2cc4d"])));
await c.end();
