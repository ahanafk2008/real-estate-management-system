import subprocess

sql = """
\\encoding UTF8
begin;
select set_config('request.jwt.claim.sub', '9bcc66d6-997a-4672-8f7a-0d0f55630472', true) as jwt_sub \\gset
set local role authenticated;
\\echo MARK
select auth.uid()::text, public.is_company_admin()::text, public.current_company_id()::text;
commit;
"""
p = subprocess.run(
    ["docker", "exec", "-i", "supabase_db_real-estate-management-system",
     "psql", "-U", "postgres", "-d", "postgres", "-Atq", "-v", "ON_ERROR_STOP=1"],
    input=sql.encode("utf-8"), capture_output=True,
)
print("stdout:", repr(p.stdout.decode("utf-8", "replace")))
print("stderr:", repr(p.stderr.decode("utf-8", "replace")))
