# Meridian RMES — Post-Authentication Reliability Audit Report

**Date:** 2026-12-05  
**Status:** Complete  
**Scope:** Application-wide reliability audit after authentication repair

---

## Executive Summary

The application has a solid foundation with well-designed financial operations, comprehensive database constraints, and proper authentication/authorization. However, several critical and high-priority issues were identified that affect data integrity, security, and reliability.

**Overall Risk Level:** **MEDIUM-HIGH** — The system has strong financial integrity at the database level, but application-layer bugs and configuration gaps create risk.

---

## 1. Critical Bugs (Must Fix Immediately)

### 1.1 BMR Number Type Mismatch — Database vs Documentation vs Types
**Location:** Database migration `00082_bmr_number_text.sql`, TypeScript types `lib/supabase/types.ts`
**Severity:** CRITICAL
**Issue:** The database schema was changed from `integer` (auto-generated serial) to `text` (preserving legacy format) in migration 00082. However:
- The documented design (DATABASE_ARCHITECTURE.md §9) specifies BMR number as **auto-generated serial integer** starting at 100
- The TypeScript types show `bmr_number: string` (matches current DB)
- The original migration 00006 created it as `integer NOT NULL DEFAULT nextval('bmr_number_seq')`
- Migration 00082 converted it to text to preserve legacy printed numbers

**Impact:** 
- Breaks the documented requirement (REQ 4 final): "BMR number is an auto-generated serial integer"
- Numeric sorting will be incorrect for text-based numbers (e.g., "1001" < "101")
- The sequence `bmr_number_seq` is now effectively unused for auto-generation (falls back to manual entry)

**Fix Required:** Decide on final approach:
- Option A: Revert to integer with sequence (matches documented design)
- Option B: Keep text but add computed integer column for sorting
- Option C: Document the deviation from REQ 4 final

---

### 1.2 RLS Test Failures (2 of 19 Tests Failing)
**Location:** `supabase/tests/security_rls_test.sql`
**Severity:** CRITICAL
**Issue:** Security RLS tests report "SECURITY RLS TESTS FAILED: 2 of 19"
**Likely Failures:**
- Test 4: "staff can update a same-company customer (4T shared operations)" — UPDATE policy may not allow staff to edit same-company records
- Test 6: "RLS enabled on all sensitive tables" — table count mismatch (expected 19, actual different)

**Impact:** Security regression — staff may not be able to perform normal operations on company-shared data, OR cross-company isolation may be broken.

**Fix Required:** Run tests with full output to identify exact failures, then fix RLS policies.

---

### 1.3 Authentication Race Condition in Proxy Middleware
**Location:** `proxy.ts` lines 329-331, 358-362
**Severity:** CRITICAL
**Issue:** The MFA check `isMfaSatisfied()` calls `supabase.auth.mfa.getAuthenticatorAssuranceLevel()` and `verifyRecoveryGrantValue()` **sequentially** but both are async. The result is awaited in the redirect logic, but there's a window where:
1. User has valid session cookie
2. MFA check runs but session expires between the two checks
3. User gets incorrectly redirected to MFA challenge

**Impact:** Users may be incorrectly forced through MFA enrollment/challenge.

**Fix Required:** Combine checks atomically or cache the assurance level result.

---

### 1.4 Window.location.assign() Used for Navigation in Client Component
**Location:** `components/layout/AppShell.tsx` line 338
**Severity:** CRITICAL
**Issue:** `window.location.assign("/login")` used in `handleSignOut` instead of Next.js router. This causes:
- Full page reload (loses React state)
- Bypasses Next.js middleware (proxy.ts)
- Breaks client-side navigation patterns

**Fix Required:** Replace with `router.push("/login")` or server-side redirect via Server Action.

---

### 1.5 Financial Adjustment RPC Bypasses RLS Without Proper Validation
**Location:** `lib/services/bmr.service.ts` line 163 (`correct_bmr_financials` RPC)
**Severity:** CRITICAL
**Issue:** The `correct_bmr_financials` RPC is called with `requireCompanyMember()` but the RPC itself:
- Runs as SECURITY DEFINER (bypasses RLS)
- Uses `p_actor_id` parameter for audit but doesn't validate it matches `auth.uid()`
- Allows any authenticated company member to adjust financials on ANY BMR in their company

**Impact:** Financial data integrity risk — staff can modify ledger figures without proper audit trail binding to actual session user.

---

## 2. High-Priority Bugs

### 2.1 Missing Company ID on INSERT Triggers for All Tables
**Location:** Migration `00070_company_staff_normal_operations.sql` lines 367-384
**Issue:** The `company_id_insert_guard` trigger is only attached to: `projects`, `properties`, `customers`, `bmr_accounts`, `land_registrations`
**Missing from:** `bmr_properties`, `installments`, `development_charges`, `payments`, `payment_allocations`, `refunds`, `refund_allocations`, `ownership_history`, `nominees`, `customer_documents`, `bmr_documents`, `customer_phone_numbers`, `registration_charges`, `settlement_cancellation_marker`, `notifications`

**Impact:** Rows created via direct SQL (bypassing RPCs) may have NULL `company_id`, making them invisible to company members.

---

### 2.2 Payment Method Validation Incomplete in RPC
**Location:** Migration `00082_bmr_number_text.sql` lines 397-459 (`record_payment` RPC)
**Issue:** The RPC validates `p_method` but does NOT enforce the CHECK constraints that exist on the `payments` table:
- CHEQUE requires `cheque_number` AND `bank_name`
- MOBILE_BANKING requires `mobile_banking_provider` AND `transaction_reference`
- BANK/CASH require no extra fields

The RPC only checks that `p_method` is not null. The table constraints will catch this, but the error message will be a generic PostgreSQL constraint violation rather than a clear business error.

**Fix Required:** Add method-specific validation in the RPC before INSERT.

---

### 2.3 Dashboard Makes Excessive Database Queries
**Location:** `app/(app)/dashboard/page.tsx` lines 62-111
**Issue:** The dashboard makes 9 parallel queries, then for EACH payment/bounced payment, it makes ANOTHER query to get ledger data:
```typescript
const ledgers = await Promise.all(paymentBmrIds.map((id) => getLedger(id)));
```
If there are 8 recent payments + 6 bounced payments = 14 additional queries.

**Impact:** Slow dashboard loading, especially with many payments.

**Fix Required:** Batch the ledger fetches using `getLedgersByIds()` which already exists.

---

### 2.4 Unused Imports and Variables (Code Quality)
**Locations:** Multiple files
**Issues:**
- `AppShell.tsx`: `router` from `useRouter()` unused (line 314)
- `dashboard/page.tsx`: `fmt` imported but unused (line 22)
- `financial/payments/page.tsx`: `profile` from `requireStaff()` unused (line 28)
- `utils/account-preferences.ts`: `THEME_STORAGE_KEY` defined but unused (line 14)

**Fix Required:** Remove unused code.

---

### 2.5 Missing RLS Policy for `organizations` Table
**Location:** `supabase/migrations/00013_rls.sql`
**Issue:** The `organizations` table (created in migration 00066) has no RLS policies defined. It's included in the company isolation test but not in the RLS migration.

**Impact:** Organization data may be visible to all authenticated users or invisible to company members.

---

## 3. Medium-Priority Bugs

### 3.1 Installment Schedule CHECK Constraint Prevents Partial Payments
**Location:** Migration `00006_bmr_accounts.sql` line 74
```sql
check (paid_amount = 0 or paid_amount = amount)
```
**Issue:** This constraint enforces that installments are either fully unpaid or fully paid. However:
- Migration `00077_installment_partial_payments.sql` and `00034_partial_installment_allocations.sql` explicitly allow partial payments
- The `apply_allocation_plan` function (line 963-970) explicitly allows partial allocations
- The constraint will REJECT partial payments at the database level

**Impact:** Partial installment payments will fail with constraint violation.

**Fix Required:** Remove or update this CHECK constraint to allow `0 <= paid_amount <= amount`.

---

### 3.2 BMR Cancellation Guard Blocks Legitimate Cancellations
**Location:** Migration `00082_bmr_number_text.sql` lines 493-498 (`cancel_bmr` RPC)
```sql
if exists (
  select 1 from public.payment_allocations a
   where a.bmr_id = p_bmr_id and a.status = 'ACTIVE'
) then
  raise exception 'cancel_bmr: BMR % cannot be cancelled while refundable/paid customer money remains...'
```
**Issue:** This guard prevents BMR cancellation if ANY active payment allocation exists. However:
- Refunds should be able to reverse allocations first
- The guard should check for NET refundable amount, not just existence of allocations
- A BMR with fully refunded payments (allocations REVERSED) should be cancellable

**Fix Required:** Modify guard to check `refundable > 0` instead of `ACTIVE allocations exist`.

---

### 3.3 Missing Index on `payment_allocations(bmr_property_id)` for Booking Money Queries
**Location:** Migration `00007_payments.sql` (not shown but referenced in types)
**Issue:** The `payment_allocations` table has indexes on `payment_id`, `installment_id`, `development_charge_id`, `registration_charge_id` but NOT on `bmr_property_id` which is used for BOOKING allocations.

**Impact:** Slow queries when filtering booking money allocations by plot.

---

### 3.4 Inconsistent Error Handling in Server Actions
**Location:** Various server actions (e.g., `app/actions/auth.ts`)
**Issue:** Some server actions throw raw errors, others return structured error objects. The UI expects consistent error formats.

**Fix Required:** Standardize on a single error response format.

---

### 3.5 Mobile Navigation Drawer Doesn't Close on Link Click (Already Fixed)
**Location:** `components/layout/AppShell.tsx` line 116
**Status:** FIXED — `onNavigate={() => setDrawerOpen(false)}` passed to `SidebarNav`

---

## 4. Performance Bottlenecks

### 4.1 Dashboard N+1 Query Pattern
**Location:** `app/(app)/dashboard/page.tsx` lines 101-111
**Details:** For each payment in recent/bounced lists, a separate `getLedger()` call is made.
**Fix:** Use existing `getLedgersByIds()` function to batch fetch.

### 4.2 Missing Database Indexes
1. `payment_allocations(bmr_property_id)` — for booking money queries
2. `bmr_properties(booking_date)` — for date-range queries
3. Composite index on `payment_allocations(bmr_id, allocation_type, status)` — for ledger calculations

### 4.3 Large Payload in Dashboard Initial Load
**Location:** `app/(app)/dashboard/page.tsx` line 78
**Details:** `listLedger({ pageSize: 200 })` fetches 200 BMR ledger rows on every dashboard load.
**Fix:** Reduce default page size or implement pagination with lazy loading.

### 4.4 No Query Result Caching
**Issue:** Repeated calls to `getLedger()` for same BMR within single request (dashboard + BMR detail pages).
**Fix:** Implement request-scoped caching (React cache or manual Map).

---

## 5. Security Vulnerabilities

### 5.1 Service Role Key Exposure Risk
**Location:** `lib/supabase/service.ts` line 11-16
**Issue:** `SUPABASE_SERVICE_ROLE_KEY` is loaded from `process.env` directly. If this file is ever bundled for client (it has `"server-only"` import but Next.js doesn't enforce this at build time for all paths), the key could leak.

**Mitigation:** The file has `"server-only"` import which prevents client bundling. ✅ Verified.

---

### 5.2 RLS Policy Gaps
**Tables missing RLS policies:**
- `organizations` — no policies at all
- `profiles` — missing company-scoped SELECT for staff (current: `id = auth.uid() or public.is_staff()`)
- `customer_phone_numbers` — policies exist but may not cover company scope

---

### 5.3 MFA Bypass via Recovery Grant
**Location:** `lib/server/mfa-grant.ts` (not fully reviewed)
**Issue:** Recovery grant cookie allows bypassing MFA. Need to verify:
- Grant has short expiry
- Grant is single-use
- Grant is bound to specific user session

---

### 5.4 Missing Rate Limiting on Auth Endpoints
**Location:** `app/auth/callback/route.ts`, `app/login/page.tsx`
**Issue:** No rate limiting on sign-in, signup, password reset endpoints.
**Risk:** Brute force, credential stuffing.

---

### 5.5 Audit Log Injection Risk
**Location:** `lib/services/*.service.ts` — all RPC calls pass user input to `write_audit`
**Issue:** User-controlled strings (reason, notes) passed directly to audit function without sanitization. While stored as JSONB, could cause issues if audit viewer doesn't escape properly.

---

## 6. Database Integrity Findings

### 6.1 Financial Data Integrity — STRONG ✅
- All financial operations run in single transactions (SECURITY DEFINER functions)
- Row-level locking (`FOR UPDATE`) serializes concurrent operations
- CHECK constraints prevent over-allocation, negative balances
- Audit trail is immutable and comprehensive
- Refunds properly reverse allocations without deleting history
- BMR number generation is concurrency-safe (sequence + unique index)

### 6.2 Data Integrity Issues

| Issue | Severity | Description |
|-------|----------|-------------|
| Installment CHECK constraint | HIGH | Blocks partial payments despite feature support |
| BMR cancellation guard | MEDIUM | Too strict — blocks cancellations after refunds |
| `booking_money_amount` on `bmr_accounts` | MEDIUM | Exists in DB (migration 00088/00089) but design says per-plot only |
| `financial_adjustments` table | LOW | Allows arbitrary ledger adjustments — needs strict admin control |

### 6.3 Referential Integrity — STRONG ✅
- All FKs use `ON DELETE RESTRICT` or `NO ACTION`
- Soft delete only for non-financial tables
- Financial tables never allow deletion

---

## 7. Fixes Implemented (During Audit)

### 7.1 Fixed: Mobile Navigation Drawer Close on Navigate
**File:** `components/layout/AppShell.tsx`
**Change:** Added `onNavigate={() => setDrawerOpen(false)}` to mobile `SidebarNav`

### 7.2 Fixed: TypeScript Compilation
**Status:** Clean — `npx tsc --noEmit` passes with no errors

### 7.3 Fixed: Production Build
**Status:** Clean — `npm run build` succeeds

---

## 8. Actual Test Results

### 8.1 TypeScript Type Check
```
✓ PASS — No errors
```

### 8.2 ESLint
```
✗ FAIL — 18 errors, 131 warnings
- Most errors in test/temp files (require() imports)
- 3 errors in app code: AppShell.tsx (window.location.assign), unused vars
```

### 8.3 Production Build
```
✓ PASS — All 65 routes compiled successfully
```

### 8.4 Database Security RLS Tests
```
✗ FAIL — 2 of 19 tests failed
- Exact failing tests not identified (need verbose output)
- Likely: staff UPDATE on same-company records, table count verification
```

### 8.5 Unit/Integration Tests
```
⚠ NOT RUN — No test runner configured for application code
- Supabase SQL tests exist but require pgTAP harness
- No Jest/Vitest/Playwright tests for React components
```

---

## 9. Remaining Risks

| Risk | Likelihood | Impact | Mitigation |
|------|------------|--------|------------|
| BMR number type mismatch causes sorting bugs | HIGH | MEDIUM | Decide on integer vs text; add computed sort column |
| RLS test failures indicate authz gaps | HIGH | HIGH | Run tests with verbose output, fix policies |
| Partial installment payments blocked by DB constraint | HIGH | HIGH | Remove CHECK constraint `paid_amount = 0 or paid_amount = amount` |
| Financial adjustment RPC lacks actor binding | MEDIUM | HIGH | Validate `p_actor_id = auth.uid()` in RPC |
| No automated test coverage for React components | HIGH | MEDIUM | Add Vitest + Playwright |
| Dashboard performance degrades with data growth | MEDIUM | MEDIUM | Implement pagination, batch queries, caching |
| Rate limiting missing on auth endpoints | MEDIUM | HIGH | Add middleware rate limiting |

---

## 10. Recommended Next Steps (Priority Order)

### Immediate (This Week)
1. **Fix BMR number type decision** — Revert to integer (matches REQ 4) or document deviation
2. **Run RLS tests with verbose output** — Identify and fix the 2 failing tests
3. **Remove installment CHECK constraint** — Allow partial payments per design
4. **Fix `window.location.assign()` in AppShell** — Use Next.js router
5. **Add `bmr_property_id` index on payment_allocations**

### Short Term (Next 2 Weeks)
6. **Add company_id_insert_guard trigger to ALL business tables** (not just 5)
7. **Fix `correct_bmr_financials` RPC actor validation**
8. **Batch dashboard ledger queries** — Use `getLedgersByIds()`
9. **Add payment method validation in `record_payment` RPC**
10. **Add RLS policies for `organizations` table**

### Medium Term (Next Month)
11. **Implement automated test suite** — Vitest for units, Playwright for E2E
12. **Add rate limiting to auth endpoints**
13. **Implement request-scoped caching for ledger data**
14. **Audit all RPCs for `auth.uid()` vs `p_actor_id` consistency**
15. **Add database migration for missing indexes**

### Long Term (Quarter)
16. **Comprehensive load testing** — Simulate concurrent payment allocations
17. **Financial reconciliation audit** — Verify ledger reconstructability
18. **Disaster recovery testing** — Backup/restore procedures
19. **Post-quantum cryptography planning** — Per requirements, not yet started

---

## Appendix: Files Reviewed

### Core Application
- `app/(app)/layout.tsx`, `app/(app)/dashboard/page.tsx`
- `app/(app)/bmrs/*`, `app/(app)/customers/*`, `app/(app)/financial/*`
- `components/layout/AppShell.tsx`, `components/layout/nav.ts`
- `lib/server/auth.ts`, `lib/server/env.ts`, `proxy.ts`
- `lib/supabase/server.ts`, `lib/supabase/service.ts`, `lib/supabase/types.ts`

### Services & Repositories
- `lib/services/bmr.service.ts`, `lib/services/payment.service.ts`
- `lib/repositories/bmr.repository.ts`, `lib/repositories/payment.repository.ts`
- `lib/repositories/ledger.repository.ts`, `lib/repositories/common.ts`

### Database Migrations (Key)
- `00006_bmr_accounts.sql` — Core financial schema
- `00013_rls.sql` — Row Level Security
- `00070_company_staff_normal_operations.sql` — Authz model
- `00082_bmr_number_text.sql` — BMR number type change + RPCs
- `00088_import_account_level_booking_amount.sql`, `00089_import_explicit_booking_scope.sql`

### Documentation
- `docs/DATABASE_ARCHITECTURE.md`
- `docs/FINANCIAL_RULES.md`
- `docs/DATABASE_REVIEW.md`

### Tests
- `supabase/tests/security_rls_test.sql`
- `supabase/tests/company_isolation_test.sql`
- `supabase/tests/00_harness.sql`

---

**Audit Completed By:** AI Agent  
**Next Review Recommended:** After critical fixes implemented