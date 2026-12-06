import json
import subprocess
from pathlib import Path

BASE = Path(__file__).resolve().parent
preview = json.loads((BASE / "g2-preview.json").read_text(encoding="utf-8"))
customers = [
    {
        "import_ref": r["import_ref"],
        "account_ref": r["account_ref"],
        "eligibility": r["eligibility"],
        "full_name": r["payload"]["full_name"],
        "father_name": r["payload"]["father_name"],
        "phone": r["payload"]["phone"],
    }
    for r in preview["records"]
    if r["entity_type"] == "CUSTOMER"
]
payload = json.dumps(customers, ensure_ascii=False)
sql = f"""
\\encoding UTF8
with staged as (
  select * from jsonb_to_recordset($g2_ident${payload}$g2_ident$::jsonb)
    as x(import_ref text, account_ref text, eligibility text,
         full_name text, father_name text, phone text)
)
select jsonb_pretty(jsonb_build_object(
  'staged_customers', (select count(*) from staged),
  'exact_matches', (
    select count(*) from staged s
    join public.customers c
      on c.deleted_at is null
     and lower(btrim(c.full_name)) = lower(btrim(s.full_name))
     and coalesce(lower(btrim(c.father_name)), '') = coalesce(lower(btrim(s.father_name)), '')
     and coalesce(btrim(c.phone), '') = coalesce(btrim(s.phone), '')
  ),
  'name_matches', (
    select count(*) from staged s
    join public.customers c
      on c.deleted_at is null
     and lower(btrim(c.full_name)) = lower(btrim(s.full_name))
  ),
  'phone_matches', (
    select count(*) from staged s
    join public.customers c
      on c.deleted_at is null
     and coalesce(btrim(s.phone), '') <> ''
     and btrim(c.phone) = btrim(s.phone)
  ),
  'exact_match_details', coalesce((
    select jsonb_agg(jsonb_build_object(
      'import_ref', s.import_ref,
      'account_ref', s.account_ref,
      'eligibility', s.eligibility,
      'payload_name', s.full_name,
      'payload_father', s.father_name,
      'payload_phone', s.phone,
      'customer_id', c.id,
      'customer_name', c.full_name,
      'customer_father', c.father_name,
      'customer_phone', c.phone,
      'company_id', c.company_id
    ) order by s.import_ref, c.id)
    from staged s
    join public.customers c
      on c.deleted_at is null
     and lower(btrim(c.full_name)) = lower(btrim(s.full_name))
     and coalesce(lower(btrim(c.father_name)), '') = coalesce(lower(btrim(s.father_name)), '')
     and coalesce(btrim(c.phone), '') = coalesce(btrim(s.phone), '')
  ), '[]'::jsonb),
  'name_match_details', coalesce((
    select jsonb_agg(jsonb_build_object(
      'import_ref', s.import_ref,
      'eligibility', s.eligibility,
      'payload_name', s.full_name,
      'payload_father', s.father_name,
      'payload_phone', s.phone,
      'customer_id', c.id,
      'customer_name', c.full_name,
      'customer_father', c.father_name,
      'customer_phone', c.phone,
      'company_id', c.company_id
    ) order by s.import_ref, c.id)
    from staged s
    join public.customers c
      on c.deleted_at is null
     and lower(btrim(c.full_name)) = lower(btrim(s.full_name))
  ), '[]'::jsonb)
));
"""
p = subprocess.run(
    ["docker", "exec", "-i", "supabase_db_real-estate-management-system",
     "psql", "-U", "postgres", "-d", "postgres", "-Atq", "-v", "ON_ERROR_STOP=1"],
    input=sql.encode("utf-8"), capture_output=True,
)
out = p.stdout.decode("utf-8", "replace").strip()
err = p.stderr.decode("utf-8", "replace").strip()
print(out)
if err:
    print("[stderr]", err)
(BASE / "db-identity-payload-check.json").write_text(out + "\n", encoding="utf-8")
