import io

# Load the Google client secret from the git-ignored supabase/.env and verify
# that supabase/config.toml resolves it via env() interpolation
# (GOTRUE_EXTERNAL_GOOGLE_SECRET). The Supabase CLI supports env() in
# config.toml but resolves it ONLY from the process environment - it does NOT
# read supabase/.env itself - so Supabase must be started through
# scripts/supabase-dev.ps1, which exports the .env values first. This script
# never prints the secret.

secret = None
for line in io.open("supabase/.env", encoding="utf-8-sig").read().splitlines():
    if line.startswith("GOTRUE_EXTERNAL_GOOGLE_SECRET="):
        secret = line.split("=", 1)[1].strip()
assert secret and secret.startswith("GOCSPX"), "secret missing/invalid shape in supabase/.env"

config = io.open("supabase/config.toml", encoding="utf-8-sig").read()
expected = 'secret = "env(GOTRUE_EXTERNAL_GOOGLE_SECRET)"'
assert expected in config, (
    'supabase/config.toml must contain secret = "env(GOTRUE_EXTERNAL_GOOGLE_SECRET)"; '
    "a literal secret in config.toml is forbidden"
)

print("OK: supabase/.env has a valid-shaped secret (not printed)")
print("OK: supabase/config.toml uses env() interpolation")
print("Start Supabase via: powershell -ExecutionPolicy Bypass -File scripts\\supabase-dev.ps1 start")
