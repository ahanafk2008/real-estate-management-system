# Meridian — Phase 1, Task 2C: Final CSP Implementation Design

**Branch:** `security/phase1-baseline-headers` (commit `9e358ed`)  
**Mode:** READ-ONLY — no implementation

---

## 1. Architecture Decision: Use Existing `proxy.ts` as Middleware

### Current Architecture
`proxy.ts` **IS the Next.js middleware** — it exports a `proxy` function and a `config` with matcher. There is no separate `middleware.ts` file.

```
Request → proxy.ts (middleware) → Server Components → Response
```

### Nonce Propagation Design (Within Existing `proxy.ts`)

**Step 1: Generate nonce in `proxy.ts` entry point**
```typescript
// proxy.ts - inside proxy() function, before any early returns
const nonce = crypto.randomUUID().replace(/-/g, "").slice(0, 32); // 32-char base64url-safe
```

**Step 2: Set nonce on ALL response objects (including redirects)**
```typescript
function setNonceHeaders(response: NextResponse, nonce: string): NextResponse {
  response.headers.set("x-csp-nonce", nonce);
  response.headers.set(
    "Content-Security-Policy",
    buildCspHeader(nonce)
  );
  return response;
}

function buildCspHeader(nonce: string): string {
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}'`,
    "style-src 'self'",
    "img-src 'self' data:",
    "connect-src 'self' https://lxjwldhxjuxwqqdpbcut.supabase.co",
    "font-src 'self'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "report-uri /api/csp-report",
  ].join("; ");
}
```

**Step 3: Apply to ALL response paths (including early returns)**
```typescript
// In proxy() function - wrap every return:
return setNonceHeaders(NextResponse.next({ request }), nonce);

// For redirects:
const redirect = redirectWithSessionCookies(appUrl("/login", request), response);
return setNonceHeaders(redirect, nonce);
```

**Step 4: Root layout reads nonce from request headers**
```tsx
// app/layout.tsx (Server Component)
import { headers } from "next/headers";

export default async function RootLayout({ children }) {
  const nonce = (await headers()).get("x-csp-nonce") ?? "";
  return (
    <html>
      <head>
        <InlineScript nonce={nonce} html={themeInitScript()} />
      </head>
      ...
    </html>
  );
}
```

**Step 5: InlineScript uses nonce**
```tsx
// components/theme/inline-script.tsx
export function InlineScript({ nonce, html }: { nonce: string; html: string }) {
  return (
    <script
      nonce={nonce}
      type={typeof window === "undefined" ? "text/javascript" : "text/plain"}
      suppressHydrationWarning
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
```

---

## 2. CSP Generated Dynamically in `proxy.ts`

**The CSP header is generated per-request in `proxy.ts`** with the fresh nonce — NOT statically in `next.config.ts`.

**`next.config.ts` keeps ONLY the baseline headers** (HSTS, X-Content-Type-Options, etc.). CSP is added dynamically in `proxy.ts` because:
- Nonce is per-request
- `next.config.ts` headers are static
- `proxy.ts` runs on every request and can generate fresh nonce

**`next.config.ts` remains unchanged** (only baseline headers).

---

## 3. Google Removed from `connect-src`

### Verification: No Browser Network Requests to Google

| Flow | Implementation | Network Request |
|------|----------------|-----------------|
| **Google OAuth** | `window.location.assign(googleOAuthUrl)` | Full-page redirect — browser navigates away, no fetch/XHR to Google |
| **OAuth Callback** | Google redirects to `/auth/callback` | Same-origin request to app |
| **Supabase Auth** | `supabase.auth.signInWithOAuth()` | Server-side exchange, not browser → Google |

**No browser `fetch`/`XHR` to Google domains.** `connect-src` only needs:
```
connect-src 'self' https://lxjwldhxjuxwqqdpbcut.supabase.co;
```

---

## 4. Route Inventory — Corrected

**Build output shows 56 routes** (not 65). All are `force-dynamic`.

| Category | Count | Routes |
|----------|-------|--------|
| **App Pages** | 47 | All `/app/**` pages with `export const dynamic = "force-dynamic"` |
| **Auth Handlers** | 6 | `/auth/callback`, `/auth/confirm`, `/auth/mfa-challenge`, `/auth/mfa-enroll`, `/auth/password-verify`, `/auth/recovery-email-verify`, `/auth/reset-password` |
| **API Routes** | 9 | `/api/*` |
| **Static** | 0 | None |

**Total: 56 routes + 1 middleware = 57 endpoints**

All routes are `force-dynamic` → `headers()` in root layout reads fresh nonce per request.

---

## 4. CSP Reporting Endpoint Design

### `app/api/csp-report/route.ts`

```typescript
import { NextRequest, NextResponse } from "next/server";

const MAX_BODY_SIZE = 10 * 1024; // 10 KB
const REPORT_RATE_LIMIT = new Map<string, { count: number; resetAt: number }>();

function getClientKey(request: NextRequest): string {
  const forwarded = request.headers.get("x-forwarded-for");
  return forwarded?.split(",")[0]?.trim() ?? "unknown";
}

function checkRateLimit(key: string): boolean {
  const now = Date.now();
  const record = REPORT_RATE_LIMIT.get(key);
  if (!record || now > record.resetAt) {
    REPORT_RATE_LIMIT.set(key, { count: 1, resetAt: now + 60_000 });
    return true;
  }
  if (record.count >= 100) return false;
  record.count++;
  return true;
}

function sanitizeReport(report: unknown): Record<string, unknown> | null {
  if (!report || typeof report !== "object") return null;
  const r = report as Record<string, unknown>;
  // Remove potentially sensitive fields
  const { "csp-report": csp, ...rest } = r;
  const reportObj = csp ?? r;
  const sanitized: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(reportObj)) {
    if (["blocked-uri", "violated-directive", "original-policy", "disposition", "document-uri", "referrer", "script-sample"].includes(key)) {
      sanitized[key] = typeof value === "string" ? value.slice(0, 500) : value;
    }
  }
  return sanitized;
}

export async function POST(request: NextRequest) {
  const key = getClientKey(request);
  if (!checkRateLimit(key)) {
    return new NextResponse("Rate limited", { status: 429 });
  }

  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json") && !contentType.includes("application/csp-report")) {
    return new NextResponse("Invalid content type", { status: 415 });
  }

  // Limit body size
  const body = await request.text();
  if (body.length > MAX_BODY_SIZE) {
    return new NextResponse("Report too large", { status: 413 });
  }

  let report: unknown;
  try {
    report = JSON.parse(body);
  } catch {
    return new NextResponse("Invalid JSON", { status: 400 });
  }

  const sanitized = sanitizeReport(report);
  if (!sanitized) {
    return new NextResponse("Invalid report structure", { status: 400 });
  }

  // Log sanitized report (no sensitive data)
  console.warn("CSP Violation:", JSON.stringify(sanitized));

  return NextResponse.json({ ok: true });
}
```

### CSP Header with Reporting
```typescript
function buildCspHeader(nonce: string): string {
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}'`,
    "style-src 'self'",
    "img-src 'self' data:",
    "connect-src 'self' https://lxjwldhxjuxwqqdpbcut.supabase.co",
    "font-src 'self'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "report-uri /api/csp-report",
  ].join("; ");
}
```

---

## 5. API Routes & Static Assets — Header Compatibility

### Static Assets (`/_next/static/*`, `/favicon.ico`, images)
- **Served by Next.js asset server** — bypasses `proxy.ts` middleware (matcher excludes them)
- **Headers:** Only `next.config.ts` baseline headers apply (HSTS, etc.)
- **No CSP** on static assets (served directly by Next.js/Vercel CDN)
- ✅ **No conflict** — CSP only on HTML responses

### API Routes (`/api/*`)
- **Skipped by `proxy.ts`** (line 218-220: `if (pathname.startsWith("/api/")) return NextResponse.next()`)
- **Headers:** Only `next.config.ts` baseline headers
- **No CSP** on API responses (JSON APIs don't execute scripts)
- ✅ **No conflict**

### HTML Responses (All App Routes)
- **Processed by `proxy.ts`** → gets CSP header with nonce
- ✅ **Correctly protected**

---

## 5. Complete Implementation Plan

### Files to Modify

| File | Changes |
|------|---------|
| **`proxy.ts`** | Generate nonce, build CSP header, apply to ALL responses (including redirects), preserve nonce on redirects |
| **`app/layout.tsx`** | Read `x-csp-nonce` from headers, pass to `InlineScript` |
| **`components/theme/inline-script.tsx`** | Accept `nonce` prop, render `<script nonce={nonce}>` |
| **`app/api/csp-report/route.ts`** | **New file** — CSP violation reporting endpoint with validation, rate limiting, sanitization |

### Files NOT Modified
- `next.config.ts` (baseline headers only)
- `app/auth/callback/route.ts` (OAuth flow unchanged)
- `app/auth/mfa-enroll/MfaEnrollForm.tsx` (QR code unchanged)
- `components/theme/inline-script.tsx` (only add nonce prop)
- All auth, MFA, OAuth logic (unchanged)

---

## 6. Corrected CSP Directives

### Production CSP (Enforced)
```
default-src 'self';
script-src 'self' 'nonce-{NONCE}';
style-src 'self';
img-src 'self' data:;
connect-src 'self' https://lxjwldhxjuxwqqdpbcut.supabase.co;
font-src 'self';
frame-ancestors 'none';
base-uri 'self';
form-action 'self';
report-uri /api/csp-report;
```

### Report-Only Version
Same directives, header name: `Content-Security-Policy-Report-Only`

---

## 7. Rollout Plan

| Phase | Action |
|-------|--------|
| **1. Report-Only** | Deploy with `Content-Security-Policy-Report-Only` header; monitor `/api/csp-report` for 1 week |
| **2. Violation Review** | Analyze reports; confirm no false positives on login, OAuth, MFA, navigation |
| **3. Enforcement** | Switch header to `Content-Security-Policy` (enforced) |
| **4. Monitoring** | Ongoing violation monitoring |

---

## 7. Unresolved Questions

| Question | Priority |
|---------|----------|
| Vercel edge middleware vs Next.js middleware nonce propagation? | Test on Vercel preview |
| Does `next/font` ever inject `<link rel="preload">` with `data:`? | Unlikely — verify in production build |
| Does Supabase Realtime (if enabled later) need `connect-src wss:`? | Not currently used |
| Report-Only CSP on Vercel edge network? | Likely compatible |

---

## Summary

| Item | Decision |
|------|----------|
| **Middleware** | Use existing `proxy.ts` (not new `middleware.ts`) |
| **Nonce generation** | In `proxy.ts` per request |
| **CSP generation** | Dynamic in `proxy.ts` per request |
| **Nonce propagation** | `proxy.ts` sets `x-csp-nonce` on all responses; redirects preserve it |
| **Google in `connect-src`** | Removed — no browser requests to Google |
| **Route count** | 56 routes (all dynamic) |
| **Reporting endpoint** | `/api/csp-report` with validation, rate limiting, sanitization |
| **Static/API routes** | Unaffected (bypass `proxy.ts`) |
| **Files to change** | 4 (`proxy.ts`, `app/layout.tsx`, `components/theme/inline-script.tsx`, new `app/api/csp-report/route.ts`) |

---

**Design Complete.** Ready for implementation approval.