# Land Registration — Forensic Audit Report

**Date:** 2026-09-30 · **Mode:** read-only (no product code, data, or auth state modified) · **App:** local dev, `localhost:3000` · **Auditor:** Cline

---

## A. Scope & Method

Surface audited: list (`/land-registration`), detail (`/land-registration/[id]`), creation flow (`/land-registration/new` + `landRegistrationCreateAction` + `create_land_registration` RPC), document download/upload APIs, the BMR-detail reverse tab (`?tab=land-registration`), and the DB/storage guards (migrations 00017 / 00025 / 00055 / 00067 / 00068 / 00070).

Method: static inspection of routes, components, repository, service, actions, migrations and RLS/storage policies; **live reproduction** in the running dev app signed in as the seeded STAFF account; authenticated REST probes for tenant isolation; responsive sweeps at 320–414 px; console/network capture. No creates, updates, deletes, uploads, logins-as-other-users in the UI, or file edits were performed. Malformed-UUID probes are expected-error paths (they fail closed).

## B. Environment & Data State

- Signed in as **Dev Staff** `00000000-0000-0000-0000-000000000002` (STAFF), company `78554339-0871-4bfc-8dc5-e93f74713d0f` — the same company as the seed owner **Dev Admin** `00000000-…-0001`.
- **8 land registrations** exist (DEMO-DEED-2025-0001..0003, DEMO-DEED-2026-0004..0008). Every row has `registered_by = owner_id =` Dev Admin and `document_storage_key` under the **admin's** uid prefix: `00000000-0000-0000-0000-000000000001/<bmr_id>/DEMO-Land-Registration-*.pdf`. Related BMRs 216/217/220/301/305/307/311/313 are COMPLETED. None of the 8 rows has `land_registration_plots` rows (pre-00055 seed vintage).
- Guards in force: BEFORE INSERT full-payment guard (00055, `v_bmr_ledger.remaining = 0`, re-checked inside the RPC), legal-fact immutability trigger, delete-forbidden triggers (registration + plot rows), plots guard (same-BMR membership), payment-guard trigger, `land_registrations` SELECT = `owner_id = auth.uid() OR company_id = current_company_id()` (00068), storage SELECT = own uid prefix only (00025).
- **Git state:** HEAD `bc37badbb2e5f6616edbb87eef527baccec7992c` — "Fix DC-01: clamp out-of-range Dev Charges pages to last valid page". Working tree contains **pre-existing** uncommitted changes (`app/(app)/financial/payments/[id]/page.tsx`, settlements pages/form, `lib/repositories/settlement.repository.ts`, `lib/services/pdf.service.ts`, `globalSearch.repository.ts`) and many untracked test folders — **none created or modified by this audit**.

## C. Live Behavior Matrix

| Route / probe | Result | Notes |
|---|---|---|
| `GET /land-registration` (STAFF) | 200 | 8 rows rendered; `View deed` ×8, `New Registration` visible |
| `?q=DEMO-DEED-2025-0001` | 200 | 1 row |
| `?q=ZZZZZZ` | 200 | empty state |
| `?q=%25` ( `%` ) | 200 | 8 rows (ILIKE wildcard — observation, not a defect) |
| `?q=%27` ( `'` ) | 200 | 0 rows, no error |
| `?page=0 / -1 / abc / 1.9 / 2 / 999999` | 200 | all clamp to the only page; 8 rows; no empty page, no recovery-pager contradiction (`clampPageToTotal`) |
| `?q=…&page=2` / `&page=999999` | 200 | filtered row set unchanged — consistent |
| `GET /land-registration/<valid-uuid>` | 200 | DEMO-DEED-2025-0001 renders; 2× `View deed`; "No per-plot land identifiers recorded" (legacy rows) |
| `GET /land-registration/<nonexistent-valid-uuid>` | 404 | `notFound()` — correct |
| `GET /land-registration/abc`, `/ZZZ-not-a-uuid-ZZZ` | **500** | dev error boundary; raw `ValidationError: invalid input syntax for type uuid` (D1) |
| `GET /land-registration/new` (STAFF) | 200 | form renders; file input present (D4); BMR 217 → plots + identifiers; BMR 213 → outstanding-balance warning; empty submit blocked by native validation (6 `:invalid`) |
| `GET /api/…/download?id=<valid-uuid>` (STAFF) | 404 | `{"error":"Document not found"}` — for all 8 admin-uploaded deeds (D3) |
| `GET /api/…/download?id=abc` | **500**, empty body | D2 |
| `GET /api/…/download` (no id) | 400 | `{"error":"Missing registration id"}` — correct contract |
| `POST /api/…/upload` (STAFF, no file) | 403 | `{"error":"You do not have ADMIN access."}` — auth checked before file handling (D4) |
| BMR detail `?tab=land-registration` (STAFF) | 200 | registration listed; `View Deed` → raw JSON 404 (D3) |

---

## D. Findings

### D1 — Malformed registration id on the detail route → HTTP 500 + raw Postgres UUID error (P2)

**Repro (live):** `GET /land-registration/abc` and `/land-registration/ZZZ-not-a-uuid-ZZZ` → **HTTP 500**. Dev shows the Next.js runtime error boundary ("This page couldn't load") and the console records the uncaught server error with a full stack:

```
ValidationError: invalid input syntax for type uuid: "abc"
    at mapError (…/lib/server/errors.ts:113 → 22P02)
    at getLandRegistration
    at LandRegistrationDetailPage
```

A raw `fetch('/land-registration/abc')` returns a body containing both the error-boundary text and `ValidationError` / `invalid input syntax` (recorded live).

**Root cause:** `app/(app)/land-registration/[id]/page.tsx` (~line 35) passes the raw route param into `getLandRegistration(id)` and only null-checks afterwards:

```ts
const registration = await getLandRegistration(id);   // throws on 22P02
if (!registration) notFound();
```

**This deviates from the repo's documented standard.** Payments, payment-edit, settlements detail, settlements-new `?bmr=` all guard with `isUuid(id) → notFound()` and comment that the guard exists precisely to "avoid leaking the raw Postgres UUID-syntax error through the error boundary" (`lib/server/validation.ts:65`, `app/(app)/financial/payments/[id]/page.tsx:39`, `…/edit/page.tsx:25`, `app/(app)/financial/settlements/[id]/page.tsx:65`, `…/settlements/new/page.tsx:29`).

**Impact:** 500 where 404 is expected; DB internals surfaced in dev; no graceful not-found path; inconsistent with sibling modules. Production would show the generic error boundary (500) rather than the app 404.

### D2 — Download API with malformed id → 500 with an **empty** body (P3)

**Repro (live):** `GET /api/land-registrations/documents/download?id=abc` → **500, bodyLen = 0**. Contrast with the same route's own contract: missing id → 400 `{"error":"Missing registration id"}`; unknown valid uuid → 404 `{"error":"Document not found"}`.

**Root cause:** `app/api/land-registrations/documents/download/route.ts:17` calls `getLandRegistration(id)` unguarded; the repository throws `ValidationError` (22P02) and the route has no catch, so Next returns an empty 500.

**Impact:** clients/devtools get an empty 500 outside the JSON error contract (no message to map or display); same root class as D1.

### D3 — Every `View deed` / `View Deed` link 404s for any user except the uploader (P2, arguably P1 for the STAFF document workflow)

**Repro (live, signed in as STAFF):**
- List page `View deed` → `/api/land-registrations/documents/download?id=1310e150-…` → **404** `{"error":"Document not found"}`.
- Detail page (both links: header action and Deed Document card) → same 404.
- BMR detail `?tab=land-registration` → `View Deed` navigates the browser to the raw JSON 404.
- Direct fetch of that URL returns 404 with body `{"error":"Document not found"}` (bodyLen 30); console logs the 404 three separate times across surfaces.

**Root cause (two independent walls, both user-scoped):**
1. Route check `app/api/land-registrations/documents/download/route.ts:22`: `registration.document_storage_key.startsWith(`${profile.id}/`)` → 404 for any non-uploader.
2. Storage RLS `00025_storage_per_user.sql`: SELECT allowed only under `auth.uid()/…`.

**Data reality:** all 8 seeded deeds were uploaded by Dev Admin, so **STAFF can open 0 of 8**; because document writes are ADMIN-only (service `attachDocument` → `requireAdmin()`, "Class B" per migration 00070 header), any deed uploaded by an admin is permanently unreadable by STAFF.

**Design contradiction:** `land_registrations` metadata is company-wide readable by design (RLS `land_registrations_select_own` in 00068: `owner_id = auth.uid() OR company_id = current_company_id()`), and the UI renders the link unconditionally whenever `document_storage_key` exists (list page, `app/(app)/land-registration/[id]/page.tsx:80/238`, `components/bmr/tabs.tsx:1042`) — so the UI advertises a document capability the backend denies to every non-uploader. Fails closed (no leak), but it is a dead end in all three surfaces.

### D4 — STAFF create-path: document upload always fails **after** the registration is inserted; form stays with re-enabled Save (P2)

**Static facts:**
- The create form renders the `Deed document` file input **unconditionally** — `components/land-registration/create-form.tsx:605-619`; the page passes no role/`canUpload` prop (`app/(app)/land-registration/new/page.tsx:17`). Live: `input[type=file]` count = 1 as STAFF at all widths.
- Record creation is Class A (`create` → `requireCompanyMember()`, migration 00070 via `create_land_registration`), i.e. STAFF-allowed.
- Document upload is Class B ADMIN-only **twice**: `app/api/land-registrations/documents/upload/route.ts:15` (`requireAdmin()`) and `lib/services/landRegistration.service.ts:124-125` ("Class B: land-registration DOCUMENT writes stay ADMIN-only").

**Live half B (no mutation):** `POST /api/…/upload` as STAFF (empty FormData) → **403** `{"error":"You do not have ADMIN access."}` — the auth rejection happens before any file/registration handling.

**Static half A (the failure sequence):** on submit the form first awaits `landRegistrationCreateAction` (registration **is inserted**), then, if a file was chosen, POSTs the upload. On the 403:

```ts
// create-form.tsx:455-460
if (!response.ok) {
  setBusy(false);
  setError(body?.error ?? "Registration created but the document upload failed.");
  return;                       // stays on /land-registration/new
}
```

So the STAFF user is shown **"You do not have ADMIN access."** in the New Registration form even though the deed was recorded, the Save button is re-enabled, and nothing navigates away. Re-submitting unchanged hits `23505` → `mapError` → `ConflictError` carrying the **raw Postgres message** (`duplicate key value violates unique constraint "land_registrations_deed_number_unique"`, `lib/server/errors.ts:107-108`); re-submitting with an edited deed number would create a **second registration for the same BMR** — `land_registrations` is unique on `deed_number` only, there is no `unique(bmr_id)` (00017:31; the gap is already documented in `ARCHITECTURE_AUDIT_REPORT.md` §line 196).

**Impact:** misleading failure signal on an operation that actually succeeded; duplicate-record risk; the UI advertises an upload control that is role-impossible for the majority role in the post-4W model (Class A record + Class B document). Not live-tested past the 403/code path because the audit is read-only (no registration was created).

---

## H. Verified-Correct Behaviors (no defect)

- **Full-payment guard works end to end:** service pre-check (`create` requires `ledger.remaining === 0` with a human-readable message), RPC re-check, and authoritative `BEFORE INSERT` trigger on `land_registrations` (00055). Live form check: picking BMR 213 shows "Outstanding balance ৳2,28,500 — this BMR must be fully paid before it can be registered."; picking BMR 217 (fully paid) shows no warning and loads its plot identifiers.
- **Create flow mechanics (STAFF, read-only):** BMR search returns "BMR 217 Remaining ৳0"; picking loads 1 plot with Mouza/Khatian/Dag inputs; empty submit is blocked by native validation (6 `:invalid` fields, no server call, no mutation); "Change" resets the selection; unit-select portal fits the 375 px viewport (top 439 → bottom 757 < 800); `landRegistrationBmrPlotsAction` is `requireStaff`-gated and read-only.
- **Valid nonexistent id → 404:** `/land-registration/<valid-random-uuid>` hits `notFound()` correctly.
- **Pagination robustness:** repository normalizes/clamps (`normalizePage`, `clampPageToTotal`, `pageRange`) — out-of-range/negative/NaN/fractional `page` values all settle on the only page; `q` + `page` combinations consistent; no empty-page or pager contradiction.
- **Search input safety:** parameterized ILIKE; `%`, `'`, `,`, `(`, `)`, `"` produce no errors (note: `%`/`_` act as wildcards by design of ILIKE).
- **Tenant isolation live (REST + RLS):** staff token → 8 rows; **company-B admin token → 0 rows**; anon → 401. `land_registrations` SELECT is company-scoped (00068) and storage is per-user (00025).
- **Data-layer integrity:** legal-fact immutability, delete-forbidden (registrations + plots), plots-BMR membership guard, `unique(land_registration_id, bmr_property_id)`, `assert_land_registration_eligible` SECURITY DEFINER.
- **Responsive:** no document-level horizontal overflow at 320/360/375/390/414 px on list, detail, and form; no inner text clipping on the sampled rows; the BMR tab strip scrolls inside its own container (by design); no dialogs/sheets in this module (only the portal unit-select, verified).

## I. Console / Network Summary

- All captured console errors trace to the deliberate reproductions: the malformed-id detail 500s (with `ValidationError` stack), the download 500/400/404 probes, and the STAFF upload 403. **No hydration errors, no unexpected 404s, no failing Supabase REST calls** on normal navigation (notifications/RSC requests all 200).
- Network: `/land-registration` and RSC navigations 200; the only non-2xx requests are the expected-error probes above.

## J. Access Matrix (this module)

| Capability | ADMIN | STAFF | Evidence |
|---|---|---|---|
| List / detail / BMR reverse tab | yes | yes | live |
| Create registration (Class A) | yes | yes | 00070 `require_company_member`; live form works |
| Upload deed document (Class B) | yes | **no** | route + service `requireAdmin()`; live 403 |
| Download any deed | only ones they uploaded | **only ones they uploaded** | route prefix check + storage RLS; live 404 for all 8 admin-uploaded deeds |
| Cross-company read | no | no | live REST: company-B token sees 0 rows |

## K. Severity Summary

| # | Defect | Severity | Live-reproduced |
|---|---|---|---|
| D1 | Malformed `[id]` detail route → 500 + raw UUID error (repo standard: `isUuid` → 404) | P2 | Yes |
| D2 | Download API malformed id → 500 empty body (self-contract broken) | P3 | Yes |
| D3 | All `View deed`/`View Deed` links 404 for non-uploaders (STAFF: 0/8 readable) | P2 (P1 for STAFF doc workflow) | Yes |
| D4 | STAFF create-path upload always fails after insert; form stays with re-enabled Save (duplicate/confusion risk) | P2 | Yes (403 half; sequence static) |

## L. Limitations, Git State & Recommendation

**Limitations**
- Read-only audit: no registration was created, so D4's resubmit consequences (23505 raw message / second registration) are code-traced, not live-executed.
- Only 8 rows exist (one page); the pager UI never renders with current data, so true multi-page paging is untestable — clamping behavior was verified instead.
- All LR demo data belongs to one company; cross-company isolation was verified live via password-grant REST tokens (0 rows for company B), not through the UI (no second-company account with reachable LR UI state exists for this module).
- Dev-mode error rendering is richer than production (raw `ValidationError` visible in dev); production equivalents are 500 + generic boundary.
- No extreme-length data exists in the seed (long names/amounts), so long-content wrapping was validated only for the demo values and the file-name strings present.

**Git state:** HEAD `bc37badbb2e5f6616edbb87eef527baccec7992c`; this audit added only this report (`tests/land-registration-audit/REPORT.md`, untracked) — no product code, migrations, seeds, or data were changed. Pre-existing uncommitted changes (settlements/payments/etc.) and untracked test folders were left untouched.

**Recommendation — LAND REGISTRATION: needs targeted fixes before acceptance.** The data layer (payment guard, immutability, RLS, tenant isolation) is sound and the responsive/form work is clean, but four user-visible defects are reproducible today: a 500/raw-error path on malformed ids (D1), an empty-500 API contract break (D2), a dead `View deed` link for every non-uploader across all three surfaces (D3), and a broken STAFF create-path upload that reports failure after the record is already written (D4). D1/D2 are one-line-pattern fixes consistent with the repo's own `isUuid → notFound()` standard; D3/D4 require a product decision (either company-scoped document access for the module, or role-gated UI that hides links/uploads STAFF cannot use). No remediation was applied per the audit brief.
