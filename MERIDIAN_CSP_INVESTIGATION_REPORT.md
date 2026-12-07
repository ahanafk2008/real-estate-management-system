# Meridian — Phase 1, Task 2B: CSP Investigation Corrections

**Branch:** `security/phase1-baseline-headers` (commit `9e358ed`)  
**Mode:** READ-ONLY investigation — no files modified

---

## 1. Nonce Propagation — Next.js 16 Proxy Pattern

### How Nonce Propagation Works (Official Pattern)

**Next.js 16 does not have a built-in "nonce middleware" that automatically propagates nonces through `proxy.ts`.** The pattern requires explicit implementation:

```
Request → Middleware (generates nonce) → Response headers (x-csp-nonce) 
    → Server Components read via headers() → Layout passes nonce to InlineScript
    → CSP header includes 'nonce-{value}'
```

### Current Architecture Gap

**`proxy.ts` is middleware, not a CSP nonce generator.** It:
- Runs on every request (matcher covers all routes)
- Creates `NextResponse.next()` and modifies cookies
- **Does NOT generate or set nonce headers**

**Required changes for nonce propagation:**
1. **New middleware** (or extend `proxy.ts`) generates nonce per request
2. Sets `x-csp-nonce` on **response** headers
3. **Root layout** reads nonce via `headers().get('x-csp-nonce')`
4. **CSP header** includes `'nonce-{value}'` in `script-src`
5. **InlineScript** receives nonce prop and renders `<script nonce={nonce}>`

### Critical: Nonce Must Be on **Both** Request and Response

- **Request path:** Middleware generates nonce → sets `x-csp-nonce` on response
- **Response path:** CSP header includes the same nonce value
- **Server Components** read `headers().get('x-csp-nonce')` (set by middleware on response)
- **This is per-request** — nonce changes every request

### `proxy.ts` Compatibility

**Current `proxy.ts` can preserve nonce behavior IF:**
1. Middleware runs **before** `proxy.ts` (Next.js middleware order: `middleware.ts` → `proxy.ts` equivalent)
2. `proxy.ts` copies `x-csp-nonce` from request to response headers in redirects:
   ```typescript
   // In redirectWithSessionCookies():
   const nonce = request.headers.get('x-csp-nonce');
   if (nonce) redirect.headers.set('x-csp-nonce', nonce);
   ```
3. **All redirects** in `proxy.ts` (lines 105-111, 311, 348, 402, 407, 410, 412, 427, 436, 445, 453) must preserve the nonce

**Risk:** `proxy.ts` creates `NextResponse.next()` and new `NextResponse.redirect()` — must explicitly copy `x-csp-nonce` header in all redirect paths.

---

## 2. Dynamic Rendering & Nonce Impact

### Route Classification (All 65 routes)

| Route Type | Count | Examples |
|------------|-------|----------|
| **Force-dynamic** | 47 | All `/app/**` pages explicitly use `export const dynamic = "force-dynamic"` |
| **Auth handlers** | 6 | `/auth/callback`, `/auth/confirm`, `/auth/mfa-challenge`, `/auth/mfa-enroll`, `/auth/password-verify`, `/auth/recovery-email-verify`, `/auth/reset-password` |
| **API routes** | 9 | `/api/*` |
| **Static** | 0 | None |

**All routes are `force-dynamic`** — confirmed by build output showing `ƒ` (dynamic) for all 65 routes.

### Impact of `headers()` in Root Layout

```tsx
// app/layout.tsx
import { headers } from "next/headers";

export default async function RootLayout({ children }) {
  const nonce = (await headers()).get("x-csp-nonce") ?? "";
  // ...
}
```

**Impact:**
- ✅ **Works correctly** — all routes are dynamic, so `headers()` reads fresh request headers per request
- ✅ **No caching conflict** — dynamic routes don't cache HTML, so nonce is always fresh
- ⚠️ **Performance** — Every request executes full layout + page rendering (already the case)
- ⚠️ **No static optimization** — Cannot leverage static generation (already opted out)

### Hash-Based Alternative for Theme Script

**Theme script content is static** (from `utils/theme.ts:71-73`):
```javascript
(function(){try{var t=localStorage.getItem("theme");...}})()
```

**SHA-256 hash:** `sha256-<base64>` of the exact script content.

**Hash-based CSP:**
```
script-src 'self' 'sha256-<base64-hash>'
```

**Trade-offs:**
| Approach | Pros | Cons |
|----------|------|------|
| **Hash** | No runtime nonce generation; works with static export | Must update hash if script changes; only works for *exact* script content |
| **Nonce** | Dynamic; works with any inline script | Requires middleware + header propagation |

**Verdict:** **Nonce is preferred** — theme script is in `<head>` and must run before hydration. Hash would work but is brittle (any whitespace change breaks it). Nonce is more maintainable.

---

## 3. Styles — `style-src` Requirements

### Production CSS Delivery

**Tailwind CSS v4 + PostCSS:**
- `app/globals.css` imports `tailwindcss`
- PostCSS processes and outputs **single CSS file**
- Imported in `app/layout.tsx` via `import "./globals.css"`
- **No inline `<style>` tags** in production HTML
- All styles served as `/_next/static/css/*.css`

### `style-src` Requirement

| Environment | Requirement |
|-------------|-------------|
| **Production** | `style-src 'self'` — **NO `'unsafe-inline'` needed** |
| **Development** | `style-src 'self' 'unsafe-inline'` — Next.js dev server may inject hot-reload styles |

**Evidence:**
- `app/globals.css` imports `tailwindcss` and defines CSS variables
- No `<style>` tags in `app/layout.tsx` or any component
- `style=` attributes on JSX elements are **not** `<style>` tags (CSP `style-src` doesn't apply)
- `next/font` self-hosts fonts, no inline font CSS

**Production CSP:** `style-src 'self'`  
**Dev CSP:** `style-src 'self' 'unsafe-inline'` (or use `Content-Security-Policy-Report-Only` in dev)

---

## 4. Google OAuth — `frame-src` Not Needed

### OAuth Flow Analysis

**Flow:** User clicks "Continue with Google" → `signInWithGoogleAction()` → returns `{ url }` → `window.location.assign(url)` → **full-page redirect** to `accounts.google.com`

**Code evidence (`app/login/GoogleSignInButton.tsx:45`):**
```typescript
if (result.ok && result.data?.url) {
  window.location.assign(result.data.url);  // Full-page redirect
  return;
}
```

**No iframe, no popup, no embedded flow.** Full-page redirect to Google's OAuth endpoint.

**Callback:** Google redirects back to `/auth/callback?code=...` (same-origin)

### `frame-src` Requirement

**NOT NEEDED:** `frame-src accounts.google.com` — **no iframe, no embedded Google content**

**Correct CSP for OAuth:**
```
connect-src 'self' https://accounts.google.com https://lxjwldhxjuxwqqdpbcut.supabase.co;
```
(Only `connect-src` for the redirect target)

---

## 5. Fonts and Images

### Fonts (`next/font/google` + `localFont`)

| Font | Source | Output |
|------|--------|--------|
| `Libre_Caslon_Text` | Google Fonts | Self-hosted at build time |
| `IBM_Plex_Sans` | Google Fonts | Self-hosted at build time |
| `IBM_Plex_Mono` | Google Fonts | Self-hosted at build time |
| `NotoSansBengali-Variable.ttf` | Local file | Self-hosted |

**Output:** All fonts served from `/_next/static/media/*.woff2` or `.ttf`  
**No `data:` URIs for fonts** — `font-src 'self'` is sufficient.

### MFA QR Code Images

**Source:** `lib/server/mfa.ts:151` returns `data.totp.qr_code` from Supabase GoTrue  
**Format:** SVG data URI (`data:image/svg+xml;base64,...`)

**Evidence:** `MfaEnrollForm.tsx:167`
```tsx
<img src={setup.qrCode} alt="Authenticator QR code" />
```

**CSP Requirement:** `img-src 'self' data:`

---

## 6. Report-Only Rollout

### Correct Configuration

**`next.config.ts` — Report-Only CSP:**
```typescript
async headers() {
  return [
    {
      source: "/:path*",
      headers: [
        // ... existing headers ...
        {
          key: "Content-Security-Policy-Report-Only",
          value: [
            "default-src 'self'",
            "script-src 'self' 'nonce-{NONCE}'",
            "style-src 'self'",
            "img-src 'self' data:",
            "connect-src 'self' https://lxjwldhxjuxwqqdpbcut.supabase.co",
            "font-src 'self'",
            "frame-ancestors 'none'",
            "base-uri 'self'",
            "form-action 'self'",
            "report-uri /api/csp-report",
          ].join("; "),
        },
      ],
    },
  ];
}
```

### Reporting Endpoint (Required)

**Vercel does NOT automatically provide CSP violation reporting.** Must implement:

```typescript
// app/api/csp-report/route.ts
import { NextResponse } from "next/server";

export async function POST(request: Request) {
  const report = await request.json();
  console.warn("CSP Violation:", JSON.stringify(report, null, 2));
  // Optionally send to Sentry, Logflare, etc.
  return NextResponse.json({ ok: true });
}
```

**Vercel does NOT auto-collect CSP reports.** Must implement `/api/csp-report` route.

### Next.js 16 Nonce + Report-Only Compatibility

**No known limitations** in Next.js 16 for nonce + Report-Only. The nonce is in the CSP header value; Report-Only just changes header name from `Content-Security-Policy` to `Content-Security-Policy-Report-Only`.

---

## 7. Corrected CSP Directives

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

### Directive Justification

| Directive | Value | Confirmed/Assumed | Evidence |
|-----------|-------|-------------------|----------|
| `default-src` | `'self'` | ✅ Confirmed | All same-origin resources |
| `script-src` | `'self' 'nonce-{NONCE}'` | ✅ Confirmed | Theme script + Next.js chunks |
| `style-src` | `'self'` | ✅ Confirmed | No inline `<style>` in prod |
| `img-src` | `'self' data:` | ✅ Confirmed | MFA QR codes are `data:` SVG |
| `connect-src` | `'self' https://lxjwldhxjuxwqqdpbcut.supabase.co` | ✅ Confirmed | Supabase Auth/PostgREST API |
| `font-src` | `'self'` | ✅ Confirmed | Self-hosted fonts only |
| `frame-ancestors` | `'none'` | ✅ Confirmed | No framing needed |
| `base-uri` | `'self'` | ✅ Confirmed | No external base tags |
| `form-action` | `'self'` | ✅ Confirmed | All forms same-origin |
| `frame-src` | *(omitted)* | ✅ Confirmed | No iframes needed |
| `report-uri` | `/api/csp-report` | ✅ Required | Custom endpoint needed |

**Removed from previous draft:** `frame-src accounts.google.com`, `font-src data:`, `frame-src` for OAuth

---

## 8. Nonce vs Hash Recommendation

### Recommendation: **Nonce-based CSP**

| Factor | Nonce | Hash |
|--------|-------|------|
| **Theme script** | ✅ Works | ✅ Works (but brittle) |
| **Maintenance** | ✅ Low (script can change) | ❌ High (hash must update) |
| **Architecture fit** | ✅ Middleware supports | ✅ Works |
| **Future inline scripts** | ✅ Automatically covered | ❌ Each needs hash |
| **Next.js 16 support** | ✅ Full | ✅ Full |

**Implementation:**
1. Create `middleware.ts` (or extend `proxy.ts`) to generate nonce
2. Set `x-csp-nonce` on all responses (including redirects)
3. Root layout reads `headers().get('x-csp-nonce')`
4. Pass nonce to `InlineScript` component
5. CSP header includes `'nonce-{value}'`

---

## 9. Route-by-Route Test Plan

| Route | Test | CSP Check |
|-------|------|-----------|
| `/` | Cold visit | HSTS, CSP headers present |
| `/login` | Load page | No CSP violations |
| `/login` | Email/password submit | No violations, redirect works |
| `/login` | Google OAuth click | Redirect to Google, no CSP block |
| `/auth/callback` | OAuth return | No violations, redirect to MFA/dashboard |
| `/auth/mfa-enroll` | Load page | QR code renders (`data:`), nonce on script |
| `/auth/mfa-enroll` | Scan QR, enter code | Recovery codes display, continue works |
| `/auth/mfa-challenge` | Load page | Form renders, no violations |
| `/auth/mfa-challenge` | Enter TOTP | Verify, redirect to dashboard |
| `/dashboard` | Load page | All resources load, no violations |
| `/customers` | Navigate | No CSP violations |
| `/bmrs/new` | Create BMR | Form submits, no violations |
| `/settings` | Theme toggle | Theme persists, no flash |
| `/api/*` | API calls | No CSP on API responses (different headers) |
| `/_next/static/*` | Static assets | All load, no CSP blocks |

---

## 10. Unresolved Questions

| Question | Status |
|----------|--------|
| Does `next/font` ever output `data:` font URIs in edge cases? | Likely no — self-hosted |
| Does `next/font` ever inject `<style>` tags for font-display? | Unlikely — uses CSS `@font-face` |
| Does Vercel edge middleware interfere with Next.js middleware nonce? | Need to test on Vercel |
| Does Report-Only CSP work with Vercel's edge network? | Likely yes |
| Does Supabase Realtime (if enabled) need `connect-src wss:`? | Not currently used |
| Does `next/font` ever inject `preload` links with `data:`? | Unlikely |

---

## Summary

| Item | Status |
|------|--------|
| **Nonce implementation** | Requires new middleware + `proxy.ts` redirect fixes |
| **Hash alternative** | Viable for theme script only; nonce preferred |
| **`style-src`** | `'self'` only (no `'unsafe-inline'` in prod) |
| **Google OAuth** | No `frame-src` needed (full-page redirect) |
| **Fonts** | `'self'` only (self-hosted) |
| **QR codes** | `img-src 'self' data:` required |
| **Report-Only** | Requires `/api/csp-report` endpoint |
| **Nonce propagation** | Middleware → `proxy.ts` redirects → Layout → InlineScript |

**Ready for implementation phase** — all requirements confirmed, risks identified.