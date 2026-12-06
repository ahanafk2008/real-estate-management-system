// Read-only RLS probe: sign in as the repo-documented dev staff account (auth only),
// then SELECT bmr_accounts with that user's JWT to see exactly what the app sees.
import { readFileSync } from "node:fs";

const env = readFileSync(new URL("../../.env.local", import.meta.url), "utf8");
const get = (k) => {
  const m = env.match(new RegExp("^" + k + "=(.*)$", "m"));
  return m ? m[1].trim() : null;
};

const url = get("NEXT_PUBLIC_SUPABASE_URL");
const anon = get("NEXT_PUBLIC_SUPABASE_ANON_KEY");

const auth = await fetch(`${url}/auth/v1/token?grant_type=password`, {
  method: "POST",
  headers: { apikey: anon, "Content-Type": "application/json" },
  body: JSON.stringify({ email: "staff@rems-dev.test", password: "password123" }),
});
const at = await auth.json();
console.log("auth status", auth.status, "user:", at?.user?.email ?? at?.error_description ?? "?");

if (at?.access_token) {
  const res = await fetch(
    `${url}/rest/v1/bmr_accounts?select=id,bmr_number,status&order=bmr_number.desc&limit=12`,
    { headers: { apikey: anon, Authorization: `Bearer ${at.access_token}` } },
  );
  const rows = await res.json();
  console.log("RLS HTTP", res.status, "visible rows as STAFF:", Array.isArray(rows) ? rows.length : rows);
}

// Also check the staff profile row via REST (as the same user)
if (at?.access_token) {
  const prof = await fetch(`${url}/rest/v1/profiles?id=eq.${at.user.id}&select=id,role,is_active`, {
    headers: { apikey: anon, Authorization: `Bearer ${at.access_token}` },
  });
  console.log("profile:", JSON.stringify(await prof.json()));
}




const res = await fetch(
  `${url}/rest/v1/bmr_accounts?select=id,bmr_number,status,customer_id,customers(full_name)&order=bmr_number.desc&limit=12`,
  { headers: { apikey: key, Authorization: `Bearer ${key}` } },
);
const text = await res.text();
console.log("HTTP", res.status);
let rows;
try {
  rows = JSON.parse(text);
} catch {
  console.log(text.slice(0, 500));
  process.exit(1);
}
if (!Array.isArray(rows)) {
  console.log(text.slice(0, 500));
  process.exit(1);
}
console.log("COUNT", rows.length);
for (const r of rows) console.log(JSON.stringify(r));
