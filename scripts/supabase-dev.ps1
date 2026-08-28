# Loads the git-ignored supabase/.env into the process environment and then
# runs the Supabase CLI. supabase/config.toml resolves the Google OAuth client
# secret via env() interpolation (GOTRUE_EXTERNAL_GOOGLE_SECRET), but the CLI
# resolves env() ONLY from the process environment - it does NOT read
# supabase/.env itself. The secret stays out of source control and out of
# config.toml; this wrapper is the only thing that bridges it.
#
# Usage:  powershell -ExecutionPolicy Bypass -File scripts\supabase-dev.ps1 start
#         powershell -ExecutionPolicy Bypass -File scripts\supabase-dev.ps1 stop
#         (any supabase CLI arguments are forwarded)

$envFile = Join-Path $PSScriptRoot "..\supabase\.env"
$loaded = 0
if (Test-Path $envFile) {
    Get-Content $envFile | ForEach-Object {
        if ($_ -match '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$') {
            Set-Item -Path "env:$($Matches[1])" -Value $Matches[2]
            $loaded++
        }
    }
}
Write-Host "[supabase-dev] loaded $loaded env var(s) from supabase/.env (values withheld)"

$cliArgs = $args -join ' '
Invoke-Expression "npx supabase $cliArgs"
exit $LASTEXITCODE

