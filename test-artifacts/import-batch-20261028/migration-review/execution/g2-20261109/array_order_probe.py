import subprocess

sql = r"""
\encoding UTF8
select array_agg(x::int)::text
from jsonb_array_elements_text(
  '[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15]'::jsonb
) x;
select array_agg(x::int)::text
from jsonb_array_elements_text('[1,2]'::jsonb) x;
"""
p = subprocess.run(
    ["docker", "exec", "-i", "supabase_db_real-estate-management-system",
     "psql", "-U", "postgres", "-d", "postgres", "-Atq", "-v", "ON_ERROR_STOP=1"],
    input=sql.encode("utf-8"), capture_output=True,
)
print(p.stdout.decode("utf-8", "replace").strip())
print(p.stderr.decode("utf-8", "replace").strip())
