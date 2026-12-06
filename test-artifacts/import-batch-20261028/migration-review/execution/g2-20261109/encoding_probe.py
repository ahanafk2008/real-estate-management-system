import hashlib
import subprocess

text = "বাংলা"
sql = "\\encoding UTF8\n" \
      "select length('%s'), md5('%s'), encode(convert_to('%s','UTF8'),'hex');\n" % (text, text, text)
p = subprocess.run(
    ["docker", "exec", "-i", "supabase_db_real-estate-management-system",
     "psql", "-U", "postgres", "-d", "postgres", "-At", "-v", "ON_ERROR_STOP=1"],
    input=sql.encode("utf-8"), capture_output=True,
)
print("stdout:", p.stdout.decode("utf-8", "replace").strip())
print("stderr:", p.stderr.decode("utf-8", "replace").strip())
print("expected md5:", hashlib.md5(text.encode("utf-8")).hexdigest())
print("expected hex:", text.encode("utf-8").hex())
