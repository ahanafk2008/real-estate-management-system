# Security Remediation Report — Meridian RMES

**Date:** 2026-12-06  
**Branch:** `security/dependency-remediation`  
**Base:** `master` (after PR #2 and PR #3 merged)

---

## Executive Summary

`npm audit` reports **15 vulnerabilities** across the dependency tree:
- **2 Critical** — `cross-spawn`, `next`
- **6 High** — `brace-expansion`, `js-yaml`, `nodemailer`, `sharp`, `source-map-js`, `zod`
- **7 Moderate** — `minimatch` (transitive via `@typescript-eslint`)

All vulnerabilities are pre-existing. None were introduced by PR #2 or PR #3.

---

## Vulnerability Details

### Critical

| Package | Current | Fixed In | Advisory | Risk |
|---------|---------|----------|----------|------|
| `cross-spawn` | 7.0.0 | 7.1.1+ | GHSA-ghv9-86vm-4v8m, GHSA-m6qr-m48x-3xhh, GHSA-w3gc-668g-rf8f | Windows command/argument injection via batch files |
| `next` | 16.3.1 | 16.5.0 | GHSA-p293-qw3h-jr36 (RCE on Windows), GHSA-2xp9-vwfh-vxw4 (RCE via AVIF), GHSA-vcvr-r3jv-pc5j (RCE in next/og), GHSA-3w37-wq28-93x7 (Draft Mode leak), GHSA-4jqv-mc3x-m676 (cache poisoning), GHSA-39w2-rjm5-chcv (MCP info disclosure), GHSA-f87g-xv8r-7p7x (metadata image bypass), GHSA-mcj8-r9mp-w47p (SSG/ISR poisoning), GHSA-cjq9-62q9-8jv4 (SSRF in Image Optimization), GHSA-2464-fhr4-w9xw (RCE via SVG), GHSA-p3m5-59mp-jv5r (DoS via Server Actions), GHSA-h694-7cp9-m8p3 (cache leak), GHSA-673q-mjm6-r5xr (RCE in use cache), GHSA-mfr8-8qww-v76h (info disclosure), GHSA-vc7v-qv4w-wrv8 (cache leak), GHSA-7qx7-33qx-rqx2 (SVG bypass), GHSA-f3mh-rxg3-f5g2 (HttpOnly cookie exposure), GHSA-pc58-hwjq-p385 (cross-client injection), GHSA-rhh4-g77r-r9qj (cross-user cache poisoning) | Multiple RCE/DoS/Info disclosure vectors |

### High

| Package | Current | Fixed In | Advisory | Risk |
|---------|---------|----------|----------|------|
| `brace-expansion` | 1.1.20 / 5.0.11 | 1.1.21+ / 5.0.12+ | GHSA-q2hr-2g5m-vwhr, GHSA-qhr7-859c-m2p7, GHSA-6j4f-fj2g-mc7p | DoS via CPU exhaustion (quadratic expansion, nested brace groups) |
| `js-yaml` | 4.3.1 | 4.3.2+ | GHSA-2883-xcg3-v3hh | CPU DoS via empty merge sources |
| `nodemailer` | ≤10.1.3 | 10.1.4+ | GHSA-8m3c-c648-2xjj, GHSA-wmmp-3585-3rmp, GHSA-2x7j-588g-ccc2, GHSA-cc9r-2j5m-2m83, GHSA-6vj9-mwq6-2f5v, GHSA-8vvx-rff5-p5rq, GHSA-v53p-9fqp-m79j, GHSA-39m8-27wv-hr27, GHSA-8c8m-p3m8-cjg8, GHSA-m943-m63m-w62w, GHSA-85x2-q946-cp5h, GHSA-4ffr-jq9g-5ffx, GHSA-g73g-hqqh-jr95, GHSA-4g23-2xm8-66gc | Email delivery bypass, DoS, SMTP credential disclosure |
| `sharp` | ≤0.35.5-rc.1 | 0.35.5+ | GHSA-rgj7-g3m4-5g8c, GHSA-wq5f-xc86-pv6w | libheif/librsvg vulnerabilities (CVE-2026-96889) |
| `source-map-js` | 1.2.1 | 1.2.2+ | GHSA-68fv-2mgg-jv7q | Event-loop DoS via indexed source-map offsets |
| `zod` | <4.6.6 | 4.6.6+ | GHSA-mrhx-c7xc-m3w5 | Memory exhaustion on oversized constrained collections |

### Moderate

| Package | Current | Fixed In | Advisory | Risk |
|---------|---------|----------|----------|------|
| `minimatch` | 7.0.0–11.0.7 | 11.0.8+ | GHSA-g3hv-75wg-m249, GHSA-c859-jr93-m5j4 | DoS via globparts amplification, `escape()` output mismatch |

---

## Remediation Strategy

### Immediate (Low Risk)
```bash
npm audit fix
```
Fixes: `brace-expansion`, `js-yaml`, `cross-spawn`, `nodemailer`, `sharp`, `source-map-js`, `zod`, `minimatch` (moderate)

### Requires Careful Testing (Breaking Changes Possible)
```bash
npm audit fix --force
```
Fixes: `next` → 16.5.0 (outside stated range `^16.3.1`)

**Next.js 16.5.0 risks:**
- App Router behavior changes
- Server Actions API modifications
- Image Optimization API updates
- Cache behavior changes for `use cache`

**Testing required:**
- All 63 routes build and render
- Authentication flows (OAuth, MFA, password reset)
- File uploads (Image Optimization)
- PDF generation (sharp dependency)
- Payment/settlement workflows
- Database migrations + 32 test suites

---

## Recommended Action Plan

1. **Create separate PR** `security/dependency-remediation`
2. **Run `npm audit fix`** — commit safe fixes
3. **Run `npm audit fix --force`** in separate commit — test Next.js 16.5.0 thoroughly
4. **Run full test suite:**
   - `npx tsc --noEmit`
   - `npm run lint` (0 errors)
   - `npm run build`
   - 32 database test suites (GitHub Actions)
5. **Manual smoke test** critical paths
6. **Merge after approval**

---

## Files to Modify

- `package.json` (dependency versions)
- `package-lock.json` (auto-generated)

---

## Notes

- Do not upgrade `next` without verifying App Router compatibility
- `sharp` upgrade may affect PDF generation (`lib/services/pdf/*`)
- `zod` upgrade may affect validation schemas (`lib/server/validation.ts`)
- `nodemailer` upgrade may affect email templates (`lib/server/email.ts`)
- All changes should be tested in staging before production merge