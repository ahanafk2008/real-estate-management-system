# MERIDIAN — MASTER SECURITY IMPLEMENTATION & DEPLOYMENT ROADMAP

**Branch:** `security/phase1-baseline-headers` (commit `9e358ed`)  
**Production Branch:** `master` (commit `1ba1bd1` - auth fix deployed)  
**Production URL:** https://meridian-demo-lac-theta.vercel.app  
**Date:** 2026-12-07  

---

## 1. REPOSITORY STATE & INITIAL AUDIT

### Current Working Tree Status
```
 M app/layout.tsx
 M components/theme/inline-script.tsx
 M proxy.ts
?? MERIDIAN_CSP_IMPLEMENTATION_DESIGN.md
?? MERIDIAN_CSP_INVESTIGATION_REPORT.md
?? MERIDIAN_CSP_TECHNICAL_VERIFICATION.md
?? MERIDIAN_SECURITY_AUDIT.md
?? MERIDIAN_SECURITY_AUDIT_VERIFICATION.md
?? app/api/csp-report/
```

### Files Already Modified (Working Tree)
| File | Status | Description |
|------|--------|-------------|
| `proxy.ts` | Modified | CSP nonce generation, CSP headers, redirect helpers, Supabase cookie refresh preservation |
| `app/layout.tsx` | Modified | Reads `x-csp-nonce` from headers, passes to `InlineScript` |
| `components/theme/inline-script.tsx` | Modified | Accepts `nonce` prop, renders `<script nonce={nonce}>` |
| `app/api/csp-report/route.ts` | New | CSP violation reporting endpoint with validation, rate limiting, sanitization |

### Key Implementation Already Complete
| Component | Status | Notes |
|-----------|--------|-------|
| Nonce generation | ✅ | `generateCspNonce()` - 32 bytes, base64url-encoded |
| CSP header generation | ✅ | Dynamic per-request in `proxy.ts` |
| CSP Report-Only header | ✅ | Applied to ALL responses via `applyCspHeaders()` |
| Nonce forwarding | ✅ | `x-csp-nonce` header + CSP request header |
| Root layout nonce reading | ✅ | `headers().get("x-csp-nonce")` |
| InlineScript nonce | ✅ | Renders `nonce={nonce}` |
| Redirect CSP preservation | ✅ | `redirectWithCsp()` preserves nonce + CSP |
| Supabase cookie refresh | ✅ | `setAll` preserves cookies + CSP headers |
| CSP Report-Only policy | ✅ | All 11 directives implemented |
| CSP report endpoint | ✅ | Full validation, rate limiting, sanitization |

---

## 2. CONFIRMED VULNERABILITIES & MITIGATIONS

### From Security Audit (Verified Against Current Source)

| ID | Finding | Severity | Current Status | Evidence |
|----|---------|----------|----------------|----------|
| **AUTH-001** | No security headers | HIGH | ✅ **MITIGATED** | `next.config.ts` now has HSTS, X-Content-Type-Options, Referrer-Policy, Permissions-Policy, X-Frame-Options |
| **AUTH-002** | No CSP | HIGH | ✅ **MITIGATED (Report-Only)** | Dynamic CSP in `proxy.ts` with nonce, Report-Only mode |
| **APP-001** | No CSP - inline scripts blocked | HIGH | ✅ **MITIGATED** | Nonce-based CSP allows inline theme script |
| **APP-003** | Missing X-Content-Type-Options | HIGH | ✅ **MITIGATED** | `nosniff` in `next.config.ts` |
| **APP-002** | No HSTS | HIGH | ✅ **MITIGATED** | `max-age=31536000; includeSubDomains` |
| **BACKUP-001** | No backup restoration procedure | CRITICAL | ❌ **NOT ADDRESSED** | Requires external Supabase access |
| **BACKUP-002** | Auth users not in pg_dump | HIGH | ❌ **NOT ADDRESSED** | Requires Supabase Dashboard |
| **BACKUP-003** | No PITR verification | HIGH | ❌ **NOT ADDRESSED** | Requires Supabase Dashboard |
| **AUTH-003** | Vercel Deployment Protection | MEDIUM | ⚠️ **REQUIRES EXTERNAL** | Needs Vercel Dashboard access |
| **AUTH-004** | `TRUSTED_PROXY_CIDRS` unverified | MEDIUM | ⚠️ **REQUIRES EXTERNAL** | Needs Vercel Dashboard |
| **AUTH-007/008** | Secret rotation unverified | MEDIUM | ⚠️ **REQUIRES EXTERNAL** | Needs Vercel/Supabase Dashboard |
| **AUTH-005/006** | Anonymous sign-ins / skip nonce | LOW | ⚠️ **CONFIG DRIFT** | `supabase/config.toml` needs production values |
| **CICD-001** | Actions pinned to major version | MEDIUM | ❌ **NOT ADDRESSED** | GitHub Actions need SHA pinning |
| **CICD-005** | Vercel auto-deploy not gated | MEDIUM | ❌ **NOT ADDRESSED** | Needs Vercel settings |

---

## 3. REMAINING RISKS & GAPS

### Code-Level (Can Fix in This Branch)
| Risk | Location | Action Required |
|------|----------|-----------------|
| CSP validation needs stricter directive allowlist | `app/api/csp-report/route.ts` | Add `violated-directive`/`disposition` allowlist |
| Rate limiter stores IP without keyed hash | `app/api/csp-report/route.ts` | Consider HMAC for IP privacy |
| CSP directives need audit against actual runtime | `proxy.ts` | Verify against Preview deployment |

### Configuration (Requires External Access)
| Risk | Where | Required Access |
|------|-------|-----------------|
| Vercel Deployment Protection bypass | Vercel Dashboard | Project Settings → Deployment Protection |
| `TRUSTED_PROXY_CIDRS` value | Vercel Dashboard | Environment Variables |
| Google OAuth secret rotation | Supabase Dashboard | Auth → Providers → Google |
| Service role key rotation | Vercel Dashboard | Environment Variables |
| Supabase PITR status | Supabase Dashboard | Database → Backups |
| `enable_anonymous_sign_ins = false` | Supabase CLI / Dashboard | `config.toml` line 42 |
| `skip_nonce_check = false` | Supabase CLI / Dashboard | `config.toml` line 117 |
| `additional_redirect_urls` explicit paths | Supabase CLI / Dashboard | `config.toml` line 37 |
| `max_enrolled_factors = 1` | Supabase CLI / Dashboard | `config.toml` line 80 |

### Operational (Documentation/Process)
| Gap | Action |
|-----|--------|
| No `RESTORE_PROCEDURE.md` | Create disaster recovery runbook |
| No migration rollback procedures | Document per-migration rollback |
| No PITR restore test | Perform on staging |
| No RTO/RPO documented | Define in restore procedure |
| GitHub Actions not pinned to SHA | Pin to immutable SHAs |
| Vercel auto-deploy not gated by CI | Add required status checks |
| No `npm audit` in CI | Add to `app-checks.yml` |
| No CodeQL/SAST | Add CodeQL workflow |

---

## 4. TEST PLAN

### Local Validation (All Must Pass)
```bash
# Run in order
npx eslint proxy.ts app/layout.tsx components/theme/inline-script.tsx app/api/csp-report/route.ts
npx tsc --noEmit
npm run build
git diff --check
```

### CSP Implementation Verification
| Check | Method | Expected |
|-------|--------|----------|
| Nonce uniqueness | Multiple requests | Different nonce each request |
| Nonce on generated scripts | View page source | `nonce="..."` on Next.js chunks |
| Nonce on theme script | View page source | `nonce="..."` on inline script |
| CSP header presence | `curl -I` | `Content-Security-Policy-Report-Only` present |
| CSP directive correctness | Header inspection | All 11 directives present |
| No `unsafe-inline` in script-src | Header inspection | Only nonce |
| Redirect preserves CSP | Follow redirect chain | CSP + nonce on redirect response |
| Cookie refresh preserves CSP | Login flow | CSP headers on all responses |

### CSP Report Endpoint Testing
| Test | Expected |
|------|----------|
| Valid JSON report | 200 OK |
| Oversized body (>10KB) | 413 Payload Too Large |
| Invalid content type | 415 Unsupported Media Type |
| Invalid JSON | 400 Bad Request |
| Malformed report structure | 400 Bad Request |
| Reporting API v1 array | 200 OK (max 20) |
| Array > 20 entries | 413 Payload Too Large |
| Rate limit exceeded | 429 Too Many Requests |
| Logged data sanitization | No paths, query strings, IPs |
| Non-HTTP URL schemes | `non-http-uri` placeholder |

### Authentication Regression Testing
| Flow | Test |
|------|------|
| Email/password signup | Account created, email sent |
| Email/password login | Session created, redirect to dashboard |
| Invalid credentials | Error shown, no session |
| Google OAuth login | Redirect to Google, callback works |
| Google OAuth signup | New account created |
| OAuth callback | Code exchange, session created |
| TOTP enrollment | QR code renders, code verified |
| TOTP challenge | Valid code → dashboard |
| Invalid TOTP | Error, retry allowed |
| Session refresh | Token rotated, CSP preserved |
| Logout | Session destroyed, redirect to login |
| Protected route access | Authenticated → allowed |
| Unauthenticated redirect | Redirect to login with CSP |
| Server Actions | `next-action` bypasses middleware |
| API routes | No CSP on JSON responses |

---

## 5. EXECUTION SEQUENCE

### Phase 1: Finalize & Validate Current Implementation (Current)
- [ ] Run all local validation checks (ESLint, TSC, Build, Git diff)
- [ ] Verify CSP report endpoint hardening
- [ ] Verify Supabase cookie refresh preservation
- [ ] Verify no authentication regressions
- [ ] Run all local tests

### Phase 2: External Configuration Verification (Requires Access)
- [ ] Verify Vercel Deployment Protection bypass
- [ ] Verify `TRUSTED_PROXY_CIDRS` in Vercel
- [ ] Verify Google OAuth secret rotation
- [ ] Verify service role key rotation
- [ ] Verify Supabase PITR status
- [ ] Update Supabase config for production values

### Phase 3: Preview Deployment & Runtime Verification
- [ ] Push security branch to GitHub
- [ ] Trigger Vercel Preview deployment
- [ ] Run full CSP runtime verification on Preview
- [ ] Run full authentication regression on Preview
- [ ] Run CSP report endpoint tests on Preview
- [ ] Collect violation data, analyze false positives

### Phase 4: CI/CD Security Hardening
- [ ] Pin GitHub Actions to immutable SHAs
- [ ] Add `npm audit` to CI
- [ ] Add CodeQL workflow
- [ ] Add required status checks for Vercel production deploy
- [ ] Add `npm audit` to CI pipeline

### Phase 5: Operational Documentation
- [ ] Create `RESTORE_PROCEDURE.md`
- [ ] Create `MIGRATION_ROLLBACK.md`
- [ ] Document `TRUSTED_PROXY_CIDRS` value
- [ ] Document Supabase Auth user backup procedure
- [ ] Define RTO/RPO in restore procedure

### Phase 5: Final Security Review & Release Gate
- [ ] Produce `MERIDIAN_FINAL_SECURITY_REPORT.md`
- [ ] All checks PASS
- [ ] Preview verification complete
- [ ] External dependencies documented
- [ ] Rollback procedure defined
- [ ] **Human authorization required for:**
  - Merge to `master`
  - Production deployment
  - CSP enforcement mode
  - Supabase production config changes

---

## 6. ROLLBACK STRATEGY

### If Preview Verification Fails
1. **Do not merge** to `master`
2. Fix issues on `security/phase1-baseline-headers`
3. Re-deploy Preview
4. Re-verify

### If Production Deployment Has Issues
1. **Immediate:** Revert Vercel deployment to previous production build
2. **Code:** `git revert <commit>` on `master`
3. **Config:** Revert Vercel/Supabase config changes
4. **Timeline:** < 15 minutes to restore

### CSP Rollback (If Enforcement Causes Issues)
1. Change header from `Content-Security-Policy` to `Content-Security-Policy-Report-Only`
2. No code revert needed - header name change only
3. Monitor violations in Report-Only mode

---

## 7. EXTERNAL DEPENDENCIES & REQUIRED APPROVALS

| Action | Required Approval | Who |
|--------|-------------------|-----|
| Vercel Deployment Protection bypass | DevOps / Vercel Admin | DevOps |
| `TRUSTED_PROXY_CIDRS` verification | DevOps / Vercel Admin | DevOps |
| Google OAuth secret rotation | Security / DevOps | DevOps |
| Service role key rotation | DevOps / Security | DevOps |
| Supabase PITR restore test | DevOps / Supabase Admin | DevOps |
| Supabase production config changes | DevOps / Supabase Admin | DevOps |
| Merge to `master` | **Human authorization** | Lead Engineer |
| Production deployment | **Human authorization** | Lead Engineer |
| CSP enforcement mode | **Human authorization** | Lead Engineer |
| Supabase config production values | **Human authorization** | DevOps |

---

## 8. CURRENT PHASE STATUS

### ✅ COMPLETED (Code Implementation)
- CSP nonce generation & propagation
- CSP Report-Only header on all HTML responses
- Nonce forwarding through request headers
- Root layout nonce reading
- InlineScript nonce support
- Redirect CSP preservation
- Supabase cookie refresh with CSP preservation
- CSP Report-Only policy (11 directives)
- CSP report endpoint with validation, rate limiting, sanitization
- Baseline security headers in `next.config.ts`

### 🔄 IN PROGRESS (Validation)
- Local validation checks
- CSP report endpoint hardening review
- Supabase cookie refresh preservation review
- Authentication regression verification

### ⏳ PENDING (External/Deployment)
- Vercel Preview deployment
- Runtime CSP verification on Preview
- Authentication regression on Preview
- External configuration verification
- CI/CD security hardening
- Operational documentation
- Final security review
- Production release gate

---

## 9. NEXT IMMEDIATE ACTIONS

1. **Run local validation** - ESLint, TSC, Build, Git diff check
2. **Complete CSP report endpoint review** - Verify directive validation, log injection prevention
3. **Verify Supabase cookie refresh** - Confirm multi-batch cookie preservation
4. **Verify auth flow integrity** - No middleware interference with `next-action`, auth handlers, API routes
5. **Run local tests** - Unit, integration, e2e
5. **If all pass:** Push branch, trigger Vercel Preview
6. **Preview verification** - Full runtime test matrix
7. **Final report** - `MERIDIAN_FINAL_SECURITY_REPORT.md`
8. **Release gate** - Human authorization for production

---

**Status:** Ready for Phase 1 validation completion  
**Blockers:** None (all code implementation complete)  
**Next Decision Point:** After local validation passes → Push for Preview deployment