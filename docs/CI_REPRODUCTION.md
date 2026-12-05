# Meridian RMES — CI Local Reproduction Guide

This document describes how to reproduce the CI pipeline locally on Windows 11 and Linux.

## Prerequisites

### Windows 11
- Docker Desktop (with WSL 2 backend enabled)
- PowerShell 7+ (pwsh) or Windows PowerShell 5.1
- Node.js 20+ (for application checks)

### Linux (Ubuntu/Debian)
- Docker Engine (`apt install docker.io` or Docker's official repo)
- PowerShell 7+ (`apt install powershell` or Microsoft's repo)
- Node.js 20+ (for application checks)

---

## 1. Application Checks

### Install dependencies
```bash
npm ci
```

### TypeScript type check
```bash
npx tsc --noEmit
```

### ESLint (application source only)
```bash
npm run lint
```
> **Note**: The lint scope is intentionally limited to tracked application source files. Untracked scratch files in the repository root are excluded via `.eslintignore` / `eslint.config.mjs`.

### Build
```bash
npm run build
```
> Requires `NEXT_TELEMETRY_DISABLED=1` to suppress telemetry prompts.

---

## 2. Database Checks (32 test suites)

The database tests run against a **disposable PostgreSQL 15 container** using the existing test harness (`supabase/tests/run_tests.ps1`). This harness:

1. Starts a throwaway `postgres:15` container
2. Applies the `00_harness.sql` (creates mock `auth.users`, `auth.uid()`, `storage.buckets`, roles)
3. Applies all 94 migrations in order
4. Applies the development seed (`seed.sql`)
5. Executes all 32 test suites (`*_test.sql`)
6. Reports individual suite results and total pass/fail
7. Destroys the container

### Windows (PowerShell)

```powershell
# Ensure Docker Desktop is running
docker info

# Run all 32 database test suites
cd supabase/tests
pwsh -ExecutionPolicy Bypass -File run_tests.ps1
```

### Linux (bash + pwsh)

```bash
# Ensure Docker daemon is running
sudo systemctl start docker
docker info

# Run all 32 database test suites
cd supabase/tests
pwsh -ExecutionPolicy Bypass -File run_tests.ps1
```

### Expected Output

```
== Checking Docker daemon ==
== Starting throwaway postgres:15 container ==
== Copying schema + tests into container ==
== Applying schema (harness + all migrations) + seed ==
Schema + seed applied OK.
== Running integrity tests ==
...
ALL 40 INTEGRITY TESTS PASSED
INTEGRITY TESTS: PASS
== Running payment recording tests ==
...
ALL 17 PAYMENT TESTS PASSED
PAYMENT TESTS: PASS
...
ALL DATABASE TESTS PASSED.
```

### Test Suite Count
- **32 suites** total
- **0 skipped** (all suites execute)
- Each suite reports `PASS` or `FAIL` with assertion details

---

## 3. Supabase Local Stack (Alternative)

For integration testing against the real Supabase stack (GoTrue, Kong, etc.):

### Start the stack
```bash
# Load local env (for Google OAuth secret)
cd supabase
# (requires supabase/.env with GOTRUE_EXTERNAL_GOOGLE_SECRET)

# Start stack
npx supabase start
```

> **Note**: The seed step in `supabase start` requires `app.environment=development` GUC. See `supabase/tests/run_tests_supabase.ps1` for a workaround that applies migrations via `supabase start` then seeds manually.

### Run migrations only (no seed)
```bash
npx supabase db reset --no-seed
```

### Apply development seed manually
```bash
# Set GUC at database level (persists across sessions)
psql "postgresql://postgres:postgres@127.0.0.1:25422/postgres" \
  -c "ALTER DATABASE postgres SET app.environment = 'development';"

# Run seed
psql "postgresql://postgres:postgres@127.0.0.1:25422/postgres" \
  -c "set app.environment='development';" -f supabase/seed/seed.sql
```

### Run test suites against local stack
```bash
# Copy test file to container
docker cp supabase/tests/integrity_test.sql supabase_db_real-estate-management-system:/tmp/integrity_test.sql

# Execute
docker exec supabase_db_real-estate-management-system psql -U postgres -d postgres -f /tmp/integrity_test.sql
```

### Stop the stack
```bash
npx supabase stop --no-backup
```

---

## 4. GitHub Actions Workflows

### `.github/workflows/app-checks.yml`
- TypeScript type check (`tsc --noEmit`)
- ESLint on application source
- Next.js build (`npm run build`)

### `.github/workflows/db-checks.yml`
- Starts Docker
- Runs `supabase/tests/run_tests.ps1` (32 suites via throwaway postgres:15)

### `.github/workflows/ci.yml`
- Orchestrates both `app-checks` and `db-checks`

### Triggers
- Pull requests targeting `master`
- Pushes to `master`
- Manual workflow dispatch

### Permissions
- `contents: read` (least privilege)

### Pinned Versions
- Node.js: 20 (via `setup-node@v4`)
- Docker: Host runner default
- Supabase CLI: Not used in CI (uses plain postgres:15 container)
- PostgreSQL: 15 (explicit in `run_tests.ps1`)

---

## 5. Verification Checklist

After running locally, verify:

- [ ] `npm ci` completes without errors
- [ ] `npx tsc --noEmit` passes (0 errors)
- [ ] `npm run lint` passes (0 errors on application source)
- [ ] `npm run build` completes successfully
- [ ] `run_tests.ps1` reports **32 suites executed**
- [ ] All 32 suites report `PASS`
- [ ] **94 migrations** applied (verified in test output)
- [ ] **0 skipped tests**
- [ ] `auth.users` permission issue: **Resolved** (harness creates mock table in disposable container)
- [ ] Total assertions passed: **1000+** (varies by suite)

---

## 6. Troubleshooting

### Docker not running
```
Error: Docker daemon is not running.
```
**Fix**: Start Docker Desktop (Windows) or `sudo systemctl start docker` (Linux).

### Port conflicts
The `run_tests.ps1` uses a random container port (5432 inside container only), so no host port conflicts.

### Supabase CLI version mismatch
CI uses pinned `postgres:15` container, not Supabase CLI. Local development can use any Supabase CLI version.

### Seed fails with "app.environment is not 'development'"
This only affects `supabase start` / `supabase db reset` (real stack). The `run_tests.ps1` harness sets the GUC inline during seed application.

### Permission denied on auth.users (Supabase local stack)
The real Supabase stack owns `auth.schema` tables via `supabase_auth_admin`. The test harness (`00_harness.sql`) cannot create tables there. **Solution**: Use the disposable postgres:15 container via `run_tests.ps1` for CI, which creates its own mock `auth.users`.

---

## 7. Key Files

| File | Purpose |
|------|---------|
| `supabase/tests/run_tests.ps1` | Main test runner (32 suites, disposable postgres:15) |
| `supabase/tests/00_harness.sql` | Mock auth/storage shims for plain PostgreSQL |
| `supabase/seed/seed.sql` | Development seed data (fake data only) |
| `supabase/migrations/*.sql` | 94 migration files (applied in order) |
| `.github/workflows/app-checks.yml` | Application CI workflow |
| `.github/workflows/db-checks.yml` | Database CI workflow |
| `.github/workflows/ci.yml` | Combined CI workflow |