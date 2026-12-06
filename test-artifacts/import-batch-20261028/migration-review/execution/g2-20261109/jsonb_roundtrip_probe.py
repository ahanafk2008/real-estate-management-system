import subprocess
from pathlib import Path

base = Path(__file__).resolve().parent
canonical = (base / "g2-canonical-payload.json").read_text(encoding="utf-8")
sql = (
    "\\encoding UTF8\n"
    "select length($g2$" + canonical + "$g2$::jsonb::text), "
    "md5($g2$" + canonical + "$g2$::jsonb::text), "
    "($g2$" + canonical + "$g2$::jsonb::text) = $g2$" + canonical + "$g2$;\n"
)
p = subprocess.run(
    ["docker", "exec", "-i", "supabase_db_real-estate-management-system",
     "psql", "-U", "postgres", "-d", "postgres", "-At", "-v", "ON_ERROR_STOP=1"],
    input=sql.encode("utf-8"), capture_output=True,
)
print("stdout:", p.stdout.decode("utf-8", "replace").strip())
print("stderr:", p.stderr.decode("utf-8", "replace").strip())
