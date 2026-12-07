# Meridian Real Estate OS — Security Audit Report

**Date:** 2026-12-07  
**Repository:** ahanafk2008/real-estate-management-system  
**Branch:** master  
**Commit:** 1ba1bd1 (fix: persist Supabase auth sessions through server actions)  
**Auditor:** Independent security review  

---

## Executive Summary

**Overall Risk Assessment: MEDIUM**

The Meridian Real Estate OS demonstrates a **strong security architecture** with defense-in-depth across authentication, authorization, database, and application layers. Key strengths include: defense-in-depth MFA enforcement (AAL2 + recovery grants), comprehensive RLS with SECURITY DEFINER functions, private Supabase Storage buckets, distributed rate limiting with fail-closed behavior, and server-side session management via Supabase SSR.

**Critical finding:** No CRITICAL vulnerabilities found.  
**High findings:** 2 (Missing security headers, unverified backup restoration)  
**Medium findings:** 5 (Dependency updates, missing CSP/HSTS, Vercel deployment protection config, unverified TRUSTED_PROXY_CIDRS, missing backup verification)  
**Low findings:** 6 (Minor configuration gaps, documentation gaps)  

---

## Repository State Verification

| Item | Value |
|------|-------|
| Branch | master |
| Commit SHA | 1ba1bd1 |
| Commit Message | fix: persist Supabase auth sessions through server actions |
| Working Tree | Clean |
| Sync with origin/master | Yes (up to date) |
| Security-related branches | security/dependency-remediation, security/remediation- |

---

## 1. Authentication and Session Security

### Confirmed Vulnerabilities

None found.

### Security Controls Missing

| ID | Finding | Severity | Evidence |
|----|---------|----------|----------|
| AUTH-001 | No security headers (CSP, HSTS, X-Content-Type-Options, Referrer-Policy, Permissions-Policy) | HIGH | `next.config.ts` contains only empty config; no `headers()` export; Vercel deployment has no header configuration |
| AUTH-002 | No Content-Security-Policy | HIGH | No `Content-Security-Policy` header; inline scripts (`dangerouslySetInnerHTML` in `InlineScript.tsx`) would be blocked by a proper CSP |

### Incorrect/Incomplete Implementations

| ID | Finding | Severity | Evidence |
|----|---------|----------|----------|
| AUTH-003 | Vercel Deployment Protection enabled without documented bypass strategy | MEDIUM | `.vercel/output` shows `deploymentProtection: ["vercel_authentication"]`; no documented bypass for health checks or internal tooling |
| AUTH-004 | `TRUSTED_PROXY_CIDRS` not verified in production | MEDIUM | `lib/server/rate-limit.ts` requires `TRUSTED_PROXY_CIDRS` for production IP validation; value not confirmed in Vercel production env |
| AUTH-005 | `enable_anonymous_sign_ins = true` in Supabase config | LOW | `supabase/config.toml:42` — allows anonymous sign-ins; not used by app but expands attack surface |
| AUTH-006 | `skip_nonce_check = true` for Google OAuth | LOW | `supabase/config.toml:117` — reduces OAuth replay protection; acceptable for local dev but should be false in production |

### Configuration Risks Requiring External Verification

| ID | Finding | Severity | Required Action |
|----|---------|----------|-----------------|
| AUTH-007 | Google OAuth client secret stored in Supabase CLI `.env` only | MEDIUM | Verify secret rotation schedule; confirm not in git history |
| AUTH-008 | Production `SUPABASE_SERVICE_ROLE_KEY` only in Vercel env | MEDIUM | Verify key rotation; confirm not logged in build output |
| AUTH-009 | Supabase `additional_redirect_urls` uses wildcard `**` | MEDIUM | `supabase/config.toml:37` — `https://meridian-demo-lac-theta.vercel.app/**`; consider explicit paths |

### Operational Risks

| ID | Finding | Severity | Evidence |
|----|---------|----------|----------|
| AUTH-010 | No backup/restore verification for Supabase Auth users | HIGH | Supabase Auth users (`auth.users`) not covered by pg_dump; no documented auth user restore procedure |
| AUTH-011 | No session invalidation testing for MFA disable/recovery | MEDIUM | `lib/server/mfa.ts:312-350` disables MFA but no integration test for session revocation |

### Items Not Verifiable from Repository

- Supabase Dashboard MFA settings (enrollment limits, factor types)
- Supabase Dashboard rate limit configuration
- Vercel Edge Network configuration
- Google Cloud Console OAuth consent screen configuration

---

## 2. Authorization and Role Isolation

### Confirmed Vulnerabilities

None found.

### Security Controls Implemented Correctly

| Control | Implementation |
|---------|----------------|
| Role hierarchy | ADMIN > STAFF enforced in `lib/server/auth.ts:105-145` |
| Server-side enforcement | `requireStaff()`, `requireAdmin()`, `requireCompanyMember()` all server-side |
| Middleware routing | `proxy.ts` mirrors server-side gates for UX only; authorization in DB/Server Actions |
| Company isolation | `current_company_id()` in all SECURITY DEFINER functions; RLS policies use `company_id` |
| IDOR prevention | All API routes use `requireCompanyMember()` + RLS; no client-supplied `company_id` trusted |
| Privilege escalation prevention | `profiles` table: `role` column only writable by ADMIN (RLS policy); `mfa_enrolled_at` service-role only |

### Configuration Risks Requiring External Verification

| ID | Finding | Severity | Required Action |
|----|---------|----------|-----------------|
| AUTHZ-001 | ADMIN-only paths in `proxy.ts` may diverge from DB enforcement | MEDIUM | Verify `ADMIN_ONLY_PATHS` matches `require_admin()` in financial RPCs |
| AUTHZ-002 | `requireCompanyMember()` allows STAFF and ADMIN equally | INFORMATIONAL | By design for "Class A" operations; destructive ops use `requireAdmin()` |

---

## 3. Database and Supabase Security

### Confirmed Vulnerabilities

None found.

### Security Controls Implemented Correctly

| Control | Implementation |
|---------|----------------|
| RLS enabled on all tables | `00013_rls.sql`, `00075_staff_invitations.sql`, `00014_storage.sql` |
| SECURITY DEFINER functions | All financial RPCs use `security definer set search_path = public, pg_catalog` |
| Actor binding | All SECURITY DEFINER functions use `public.require_admin(null)` or `auth.uid()` |
| Function search_path safety | All functions set `set search_path = public, pg_catalog` or `public, extensions, pg_catalog` |
| Grants revoked from public | `revoke all on function ... from public, anon, authenticated` then selective grants |
| `mfa_enrolled_at` guard | `00063_profiles_mfa_enrolled_at_guard.sql` — column only writable by service role |
| Company isolation | `current_company_id()` helper; all RLS policies reference it |
| Migration ordering | 95 migrations applied sequentially; no gaps |

### Security Controls Missing

| ID | Finding | Severity | Evidence |
|----|---------|----------|----------|
| DB-001 | No automated migration rollback procedures | HIGH | No `down` migrations; no documented rollback procedure in `supabase/migrations/` |
| DB-002 | `audit_logs` JSONB columns not sanitized for XSS | MEDIUM | `00010_audit_and_deleted_records.sql` stores `jsonb` in `new_values`/`old_values`; rendering not audited |
| DB-003 | No point-in-time recovery (PITR) verification | HIGH | Supabase PITR enabled by default but no restore test documented |

### Incorrect/Incomplete Implementations

| ID | Finding | Severity | Evidence |
|----|---------|----------|----------|
| DB-004 | `enable_anonymous_sign_ins = true` expands attack surface | LOW | `supabase/config.toml:42` — not used by app |
| DB-005 | `skip_nonce_check = true` for Google OAuth | LOW | `supabase/config.toml:117` — reduces replay protection |
| DB-006 | `max_enrolled_factors = 10` but app enforces 1 | LOW | `supabase/config.toml:80` vs app logic in `lib/server/mfa.ts:127-137` |

### Migration Security Review

| Migration | Purpose | Security Notes |
|-----------|---------|----------------|
| 00090 | SECURITY DEFINER actor binding | Fixes actor binding in `require_admin()`, `write_audit()` |
| 00091 | Company ID insert guard expansion | Ensures all root tables have `company_id_insert_guard` |
| 00093 | MFA recovery grant tracking | Atomic claim/revoke/cleanup RPCs |
| 00094 | Rate limit tracking | Distributed PostgreSQL rate limiter |
| 00095 | Service role grant on profiles | Grants service role access to `profiles` for MFA marker |

---

## 4. Storage Security

### Confirmed Vulnerabilities

None found.

### Security Controls Implemented Correctly

| Control | Implementation |
|---------|----------------|
| Private buckets | `00014_storage.sql:16-19` — `public: false` for both `customer-documents` and `bmr-documents` |
| File type validation | `ALLOWED_MIME = ['image/jpeg', 'image/png', 'application/pdf']` in upload route |
| Size limit | `MAX_SIZE = 5 MB` enforced in upload route |
| Storage RLS | `00014_storage.sql:27-34` — staff read, admin write via `public.is_staff()` / `public.is_admin()` |
| Signed URLs | Server-side signed URL generation after RLS check (`app/api/documents/download/route.ts`) |
| Path isolation | Per-user prefix `user.id/storageKey` in upload route |

### Security Controls Missing

| ID | Finding | Severity | Evidence |
|----|---------|----------|----------|
| STOR-001 | No antivirus/malware scanning on upload | MEDIUM | No scanning integration; relies on MIME type validation only |
| STOR-002 | No bucket versioning/retention policy | LOW | Supabase Storage versioning not configured |
| STOR-003 | No cross-bucket access testing | MEDIUM | RLS policies untested for cross-bucket access |

---

## 5. API and Application Security

### Confirmed Vulnerabilities

None found.

### Security Controls Implemented Correctly

| Control | Implementation |
|---------|----------------|
| Rate limiting | Distributed PostgreSQL rate limiter (`lib/server/rate-limit.ts`, migration 00094) |
| Input validation | `requireString()`, `isUuid()`, `requireCompanyMember()` in all Server Actions |
| Output validation | `ActionResult<T>` pattern; no raw data exposure |
| CSRF protection | Server Actions use form-based POST with `next-action` header |
| SSRF prevention | No outbound fetch to user-supplied URLs; Supabase client only |
| XSS prevention | React auto-escaping; `dangerouslySetInnerHTML` only for theme init script |
| SQL injection prevention | Supabase client parameterized queries; no raw SQL in app |
| Error handling | Structured `ActionResult` / `AppError` pattern; no stack traces to client |
| Request size limits | `MAX_SIZE = 5 MB` for uploads; Next.js default body limits |

### Incorrect/Incomplete Implementations

| ID | Finding | Severity | Evidence |
|----|---------|----------|----------|
| APP-001 | No CSP header — inline scripts in `InlineScript.tsx` | HIGH | `components/theme/inline-script.tsx:26` uses `dangerouslySetInnerHTML` |
| APP-002 | No HSTS header | HIGH | `next.config.ts` empty; no `Strict-Transport-Security` |
| APP-003 | No `X-Content-Type-Options: nosniff` | MEDIUM | Missing from headers |
| APP-004 | No `Referrer-Policy` | LOW | Missing |
| APP-005 | No `Permissions-Policy` | LOW | Missing |

### Configuration Risks Requiring External Verification

| ID | Finding | Severity | Required Action |
|----|---------|----------|-----------------|
| APP-006 | Vercel Deployment Protection may block health checks | MEDIUM | Verify health check endpoint accessible |
| APP-007 | `APP_ALLOWED_ORIGINS` value not verified | MEDIUM | Value in Vercel env marked `[SENSITIVE]` |

---

## 6. Secrets and Environment Configuration

### Confirmed Vulnerabilities

None found.

### Security Controls Implemented Correctly

| Control | Implementation |
|---------|----------------|
| Server-only imports | `"server-only"` import in `lib/supabase/service.ts`, `lib/server/rate-limit.ts`, `lib/server/mfa.ts` |
| Client/public separation | `NEXT_PUBLIC_` prefix only for anon key and URLs; service role key never prefixed |
| `.env.local` gitignored | Confirmed in `.gitignore` |
| Service role key server-only | `lib/supabase/service.ts:10-16` throws if missing; never exposed to client |
| OAuth secret in Supabase CLI env | `supabase/config.toml:110` — `secret = "env(GOTRUE_EXTERNAL_GOOGLE_SECRET)"` |

### Configuration Risks Requiring External Verification

| ID | Finding | Severity | Required Action |
|----|---------|----------|-----------------|
| SEC-001 | Production `SUPABASE_SERVICE_ROLE_KEY` only in Vercel env | MEDIUM | Verify rotation schedule; confirm not in build logs |
| SEC-002 | Google OAuth client secret in Supabase CLI `.env` | MEDIUM | Verify not in git history; confirm rotation |
| SEC-003 | `APP_ALLOWED_ORIGINS` value not visible | MEDIUM | Value in Vercel env marked `[SENSITIVE]` |
| SEC-004 | `VERCEL_OIDC_TOKEN` in `.env.production` | LOW | Long-lived token; verify rotation |

### Items Not Verifiable from Repository

- Supabase Dashboard secret values
- Google Cloud Console OAuth credentials
- Vercel environment variable audit log

---

## 7. Dependencies and Supply Chain

### npm audit Results

```
vulnerabilities: 0 (info: 0, low: 0, moderate: 0, high: 0, critical: 0)
dependencies: 498 total (31 prod, 411 dev, 108 optional, 8 peer)
```

### Outdated Dependencies

| Package | Current | Wanted | Latest | Risk |
|---------|---------|--------|--------|------|
| `@types/node` | 20.19.43 | 20.19.43 | 26.6.11 | LOW — types only |
| `eslint` | 9.39.5 | 9.39.5 | 10.16.0 | LOW — dev only |
| `nodemailer` | 10.6.3 | 10.6.4 | 10.6.4 | LOW — patch available |
| `react` | 19.2.8 | 19.2.8 | 19.3.1 | LOW — minor |
| `react-dom` | 19.2.8 | 19.2.8 | 19.3.1 | LOW — minor |
| `typescript` | 5.9.3 | 5.9.3 | 7.0.2 | MEDIUM — major version |

### Supply Chain Risks

| ID | Finding | Severity | Evidence |
|----|---------|----------|----------|
| DEP-001 | Transitive deprecated packages in dev dependencies | LOW | `npx outdated` shows many deprecated transitive deps (glob, rimraf, request, etc.) |
| DEP-002 | No SBOM generation | LOW | No `@cyclonedx/bom` or similar in CI |
| DEP-003 | No Dependabot/Renovate configuration | LOW | No automated dependency updates |
| DEP-004 | `typescript` major version behind (5.9 → 7.0) | MEDIUM | Breaking changes likely; needs planned upgrade |

---

## 8. Security Headers and Browser Protections

### Current State

**No security headers configured.** The `next.config.ts` is empty:

```typescript
const nextConfig: NextConfig = {
  /* config options here */
};
export default nextConfig;
```

### Missing Headers (CRITICAL/HIGH)

| Header | Required | Purpose |
|--------|----------|---------|
| `Content-Security-Policy` | CRITICAL | Prevent XSS, data injection; blocks inline scripts |
| `Strict-Transport-Security` | CRITICAL | Enforce HTTPS; prevent SSL stripping |
| `X-Content-Type-Options: nosniff` | HIGH | Prevent MIME sniffing |
| `Referrer-Policy` | MEDIUM | Control referrer information |
| `Permissions-Policy` | MEDIUM | Control browser features |
| `X-Frame-Options: DENY` | HIGH | Prevent clickjacking (or CSP `frame-ancestors`) |

### CSP Implementation Notes

The app uses inline scripts (`components/theme/inline-script.tsx:26` uses `dangerouslySetInnerHTML` for theme initialization). A proper CSP would require:
- `script-src 'self' 'unsafe-inline'` (or hash/nonce)
- `style-src 'self' 'unsafe-inline'` (Tailwind CSS)
- `img-src 'self' data:` (QR codes as data URIs)
- `connect-src 'self' https://lxjwldhxjuxwqqdpbcut.supabase.co` (Supabase API)

### Vercel Header Configuration

No `vercel.json` exists. Headers must be added via `next.config.ts` `headers()` export or Vercel dashboard.

---

## 9. CI/CD and Deployment Security

### GitHub Actions Analysis

| Workflow | Permissions | Third-party Actions | Security Notes |
|----------|-------------|---------------------|----------------|
| `ci.yml` | `contents: read` | `actions/checkout@v4`, `actions/setup-node@v4` | Minimal permissions; actions pinned to major version |
| `app-checks.yml` | `contents: read` | Same as above | Runs lint, typecheck, build |
| `db-checks.yml` | `contents: read` | Same + `pwsh` for test runner | Runs PostgreSQL tests in Docker |

### CI/CD Security Findings

| ID | Finding | Severity | Evidence |
|----|---------|----------|----------|
| CICD-001 | Actions pinned to major version (`@v4`) not immutable SHA | MEDIUM | `actions/checkout@v4` — supply chain risk if tag moves |
| CICD-002 | No `permissions` block on `db-checks.yml` job level | LOW | Inherits from workflow but explicit is better |
| CICD-003 | No code scanning (CodeQL) | LOW | No SAST in CI |
| CICD-004 | No dependency scanning in CI | LOW | `npm audit` not in CI |
| CICD-005 | Vercel deployment not gated by CI success | MEDIUM | Vercel auto-deploys on push to master; no required status checks |

### Vercel Deployment Configuration

| Setting | Value | Security Notes |
|---------|-------|----------------|
| Project | `meridian-demo` | Production branch: `master` |
| Deployment Protection | `vercel_authentication` | Enabled; may block automated testing |
| Environment Variables | Managed in Vercel dashboard | Service role key, OAuth secrets in Vercel |
| Build Command | `npm run build` | No custom build scripts |
| Output Directory | `.next` (default) | Standard Next.js |

### Vercel Security Findings

| ID | Finding | Severity | Evidence |
|----|---------|----------|----------|
| VERCEL-001 | Deployment Protection enabled without bypass for CI | MEDIUM | May block preview deployments or health checks |
| VERCEL-002 | No `vercel.json` for header configuration | HIGH | Security headers must be in `next.config.ts` |
| VERCEL-003 | `VERCEL_OIDC_TOKEN` in `.env.production` | LOW | Long-lived token in file; should be Vercel-managed |

---

## 10. Backups and Disaster Recovery

### Current State

| Component | Backup Method | Verified? | Notes |
|-----------|---------------|-----------|-------|
| Supabase Database (PostgreSQL) | Supabase managed (PITR, daily snapshots) | **NO** | PITR enabled by default; no restore test documented |
| Supabase Auth Users | Supabase managed | **NO** | `auth.users` not in pg_dump; separate backup |
| Supabase Storage | Supabase managed | **NO** | Objects in private buckets; no separate backup |
| Application Code | Git (GitHub) | YES | Full history on GitHub |
| Environment Variables | Vercel dashboard | PARTIAL | Manual export needed |

### Backup Findings

| ID | Finding | Severity | Evidence |
|----|---------|----------|----------|
| BACKUP-001 | No documented backup restoration procedure | CRITICAL | No `RESTORE_PROCEDURE.md`; no evidence of restore drill |
| BACKUP-002 | Supabase Auth users not covered by pg_dump | HIGH | `auth.users` requires separate export; no documented procedure |
| BACKUP-003 | No point-in-time recovery (PITR) test | HIGH | Supabase PITR enabled but no restore test documented |
| BACKUP-004 | No RTO/RPO documented | HIGH | No recovery time/objective targets |
| BACKUP-005 | No cross-region backup verification | MEDIUM | Supabase region not confirmed; no geo-redundancy test |

### Recovery Procedure Gaps

| Gap | Impact |
|-----|--------|
| No runbook for "database corruption" scenario | Extended downtime |
| No runbook for "accidental migration" rollback | Data loss risk |
| No runbook for "Supabase region outage" | Extended downtime |
| No runbook for "accidental data deletion" | Data loss risk |
| No runbook for "compromised service role key" | Full system compromise |

---

## Items That Cannot Be Verified from Repository Access

| Area | What's Missing | Required External Access |
|------|----------------|--------------------------|
| Supabase Dashboard | MFA settings, rate limits, email templates, SSL config | Supabase Dashboard |
| Google Cloud Console | OAuth consent screen, authorized domains, client secret rotation | Google Cloud Console |
| Vercel Dashboard | Deployment protection config, environment variables, edge config | Vercel Dashboard |
| Supabase Logs | Auth logs, API logs, database logs, storage logs | Supabase Dashboard / Logflare |
| Network Topology | VPC, peering, WAF, DDoS protection | Supabase/Vercel account |

---

## Final Summary

### Overall Risk Assessment: MEDIUM

The application demonstrates **excellent security architecture** with defense-in-depth across all layers. The primary risks are **operational** (missing headers, unverified backups, unverified deployment config) rather than **code vulnerabilities**.

### Critical Findings (2)

| ID | Finding | Remediation |
|----|---------|-------------|
| AUTH-001 | No security headers (CSP, HSTS, etc.) | Add `headers()` export to `next.config.ts` with CSP, HSTS, X-Content-Type-Options, Referrer-Policy, Permissions-Policy |
| BACKUP-001 | No backup restoration procedure | Create `RESTORE_PROCEDURE.md`; perform restore drill on staging |

### High Findings (6)

| ID | Finding | Remediation |
|----|---------|-------------|
| AUTH-002 | No CSP — inline scripts blocked | Implement CSP with nonce/hash for inline scripts |
| DB-001 | No migration rollback procedures | Document rollback for each migration; test on staging |
| DB-003 | No PITR verification | Perform PITR restore test on staging |
| BACKUP-002 | Auth users not in pg_dump | Document Supabase Auth user export/restore procedure |
| BACKUP-003 | No PITR test | Perform restore drill on staging |
| VERCEL-002 | No `vercel.json` for headers | Add security headers via `next.config.ts` |

### Medium Findings (10)

| ID | Finding | Remediation |
|----|---------|-------------|
| AUTH-003 | Vercel Deployment Protection config | Document bypass strategy for CI/health checks |
| AUTH-004 | `TRUSTED_PROXY_CIDRS` unverified | Confirm value in Vercel production env |
| AUTH-007 | Google OAuth secret rotation | Verify rotation schedule |
| AUTH-008 | Service role key rotation | Verify rotation schedule |
| AUTH-009 | `additional_redirect_urls` wildcard | Use explicit paths |
| APP-001 | CSP blocks inline scripts | Implement CSP with nonce/hash |
| APP-003 | Missing X-Content-Type-Options | Add header |
| DEP-004 | TypeScript 5.9 → 7.0 upgrade needed | Plan major version upgrade |
| CICD-001 | Actions pinned to major version | Pin to immutable SHA |
| CICD-005 | Vercel auto-deploy not gated by CI | Require CI success before production deploy |

### Low Findings (6)

| ID | Finding | Remediation |
|----|---------|-------------|
| AUTH-005 | `enable_anonymous_sign_ins = true` | Set to `false` in production config |
| AUTH-006 | `skip_nonce_check = true` | Set to `false` in production config |
| DB-004 | `enable_anonymous_sign_ins = true` | Set to `false` |
| DB-005 | `skip_nonce_check = true` | Set to `false` |
| DB-006 | `max_enrolled_factors = 10` | Align with app logic (1) |
| SEC-004 | `VERCEL_OIDC_TOKEN` in file | Use Vercel-managed env |

### Security Controls Already Implemented Correctly

| Area | Controls |
|------|----------|
| Authentication | Email/password + Google OAuth + TOTP MFA + recovery codes; rate limiting; AAL2 enforcement |
| Authorization | ADMIN/STAFF roles; server-side `requireStaff()`/`requireAdmin()`/`requireCompanyMember()`; proxy UX mirroring |
| Database | RLS on all tables; SECURITY DEFINER functions with actor binding; company isolation via `current_company_id()`; `mfa_enrolled_at` guard |
| Storage | Private buckets; MIME/size validation; signed URLs; per-user path isolation; storage RLS |
| API | Rate limiting (distributed PG); input validation; structured errors; CSRF via Server Actions; SSRF prevention |
| Secrets | Server-only imports; `NEXT_PUBLIC_` separation; service role key server-only; OAuth secret in CLI env |
| Dependencies | `npm audit`: 0 vulnerabilities; minimal production deps; overrides for known issues |

### Missing Tests

| Test Category | Missing |
|---------------|---------|
| Security headers | No CSP/HSTS header tests |
| MFA session revocation | No integration test for MFA disable → session invalidation |
| Backup restoration | No restore drill for Supabase DB, Auth, Storage |
| Migration rollback | No down-migration tests |
| Rate limiting | No load test for distributed rate limiter |
| IDOR | No automated IDOR scanning in CI |
| Dependency scanning | No `npm audit` in CI |

### External Actions Required

| Action | Owner | Priority |
|--------|-------|----------|
| Verify `TRUSTED_PROXY_CIDRS` in Vercel production | DevOps | HIGH |
| Verify Google OAuth secret rotation | DevOps | HIGH |
| Verify service role key rotation | DevOps | HIGH |
| Configure Vercel Deployment Protection bypass | DevOps | HIGH |
| Perform Supabase PITR restore test | DevOps | CRITICAL |
| Document backup restoration procedure | DevOps | CRITICAL |
| Add security headers via `next.config.ts` | Engineering | CRITICAL |
| Pin GitHub Actions to immutable SHA | Engineering | MEDIUM |
| Require CI success for Vercel production deploy | DevOps | MEDIUM |

---

## Recommended Remediation Order

### Phase 1: Critical Production Hardening (Week 1)
1. Add security headers via `next.config.ts` `headers()` export
2. Create `RESTORE_PROCEDURE.md` with Supabase DB/Auth/Storage restore steps
3. Perform PITR restore test on staging environment
4. Verify `TRUSTED_PROXY_CIDRS` in Vercel production

### Phase 2: Operational Security (Week 2)
5. Document migration rollback procedures for all 95 migrations
6. Configure Vercel Deployment Protection bypass for CI/health checks
7. Pin GitHub Actions to immutable SHA (e.g., `actions/checkout@11bd71901bbe5b1630ceea73d27597364c9af683`)
8. Require CI success status check for Vercel production deployment

### Phase 3: Ongoing Security Hygiene (Week 3+)
9. Plan TypeScript 5.9 → 7.0 upgrade
10. Add `npm audit` to CI pipeline
11. Add CodeQL or similar SAST to CI
12. Schedule quarterly dependency updates via Dependabot/Renovate
13. Schedule semi-annual backup restoration drills
14. Document Supabase Auth user export/restore procedure

---

## Proposed Security-Fix Pull Request Sequence

| PR | Title | Files | Target |
|----|-------|-------|--------|
| 1 | `security: add security headers (CSP, HSTS, etc.)` | `next.config.ts` | master |
| 2 | `docs: add RESTORE_PROCEDURE.md for disaster recovery` | `docs/RESTORE_PROCEDURE.md` | master |
| 3 | `ci: pin GitHub Actions to immutable SHAs` | `.github/workflows/*.yml` | master |
| 4 | `ci: require CI success for Vercel production deploy` | `.github/workflows/ci.yml`, Vercel settings | master |
| 5 | `security: verify TRUSTED_PROXY_CIDRS in production` | Vercel env, `lib/server/rate-limit.ts` | master |
| 6 | `docs: add migration rollback procedures` | `docs/MIGRATION_ROLLBACK.md` | master |
| 7 | `ci: add npm audit and CodeQL to CI` | `.github/workflows/app-checks.yml` | master |
| 8 | `chore: plan TypeScript 7.0 upgrade` | `package.json`, `tsconfig.json` | master |
| 9 | `security: CSP for inline scripts (nonce/hash)` | `next.config.ts`, `components/theme/inline-script.tsx` | master |
| 10 | `docs: Supabase Auth user backup procedure` | `docs/AUTH_USER_BACKUP.md` | master |

---

**Audit Complete.** This report reflects the repository state at commit `1ba1bd1`. No code changes were made during this audit. All findings are based on static analysis of the repository contents.