"use server";

import { requireStaff } from "@/lib/server/auth";
import { searchLedger, getLedgersByIds } from "@/lib/repositories/ledger.repository";
import { searchCustomers } from "@/lib/repositories/customer.repository";
import { searchPayments } from "@/lib/repositories/payment.repository";
import { getBmrsByIds } from "@/lib/repositories/bmr.repository";
import { getCustomersByIds } from "@/lib/repositories/customer.repository";
import { getProjectsByIds } from "@/lib/repositories/project.repository";
import { fail, mapError, ok, type ActionResult } from "@/lib/server/errors";
import { createLogger, newRequestId } from "@/lib/server/logger";
import { listLedger } from "@/lib/repositories/ledger.repository";
import { searchProperties } from "@/lib/repositories/property.repository";
import type { BmrStatus } from "@/lib/supabase/types";
import { runUniversalSearch } from "@/lib/services/search.service";
import type { UniversalSearchResult } from "@/lib/search/types";

export async function searchLedgerAction(
  query: string,
  options?: { pageSize?: number; bmrStatus?: BmrStatus }
): Promise<
  ActionResult<
    {
      bmr_id: string;
      bmr_number: string | null;
      remaining: number;
      customer_name: string | null;
      project_name: string | null;
      bmr_status: BmrStatus;
    }[]
  >
> {
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  try {
    await requireStaff();
    const result = await searchLedger(query, { pageSize: options?.pageSize ?? 8, ...(options?.bmrStatus ? { bmrStatus: options.bmrStatus } : {}) });

    // v_bmr_ledger only carries the foreign keys; resolve identity fields so
    // pickers can display/disambiguate BMRs by customer and project (the same
    // enrichment the BMRs list page applies to ledger rows).
    const [customers, projects] = await Promise.all([
      getCustomersByIds([...new Set(result.rows.map((r) => r.customer_id))]),
      getProjectsByIds([...new Set(result.rows.map((r) => r.project_id))]),
    ]);
    const customerName = new Map(customers.map((c) => [c.id, c.full_name]));
    const projectName = new Map(projects.map((p) => [p.id, p.name]));

    return ok(
      result.rows.map((r) => ({
        bmr_id: r.bmr_id,
        bmr_number: r.bmr_number,
        remaining: r.remaining,
        customer_name: customerName.get(r.customer_id) ?? null,
        project_name: projectName.get(r.project_id) ?? null,
        bmr_status: r.bmr_status,
      }))
    );
  } catch (error) {
    const mapped = mapError(error);
    logger.error("search-ledger", mapped, { query });
    return fail(error);
  }
}

export async function searchCustomersAction(
  query: string,
  options?: { pageSize?: number }
): Promise<ActionResult<{ id: string; full_name: string; phone: string | null }[]>> {
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  try {
    await requireStaff();
    const result = await searchCustomers(query, { pageSize: options?.pageSize ?? 8 });
    return ok(result.rows.map((c) => ({ id: c.id, full_name: c.full_name, phone: c.phone })));
  } catch (error) {
    const mapped = mapError(error);
    logger.error("search-customers", mapped, { query });
    return fail(error);
  }
}

export async function searchPaymentsAction(
  query: string,
  options?: { pageSize?: number; refundEligible?: boolean }
): Promise<
  ActionResult<
    {
      payment_id: string;
      receipt_number: string | null;
      bmr_id: string;
      amount: number;
      bmr_number?: string | null;
      customer_name?: string | null;
    }[]
  >
> {
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  try {
    await requireStaff();
    // refundEligible is pushed into the repository's SQL filters so the page
    // window cannot be filled by ineligible rows; the JS re-check below stays
    // as defense in depth (the refund_payment RPC remains the authority).
    const result = await searchPayments(query, { pageSize: options?.pageSize ?? 8, refundEligible: options?.refundEligible });
    let rows = result.rows;
    if (options?.refundEligible) {
      // Mirror the server-side refund_payment guard: refunds only against
      // ACTIVE payments on ACTIVE BMRs. Exclude everything else (e.g. a
      // cancelled settlement payment, or any payment of a COMPLETED BMR) so
      // the picker never offers a pick that is guaranteed to be rejected.
      rows = rows.filter((r) => r.status === "ACTIVE");
      const bmrIds = [...new Set(rows.map((r) => r.bmr_id))];
      const bmrs = await getBmrsByIds(bmrIds);
      const activeBmrIds = new Set(bmrs.filter((b) => b.status === "ACTIVE").map((b) => b.id));
      rows = rows.filter((r) => activeBmrIds.has(r.bmr_id));
    }
    // v_bmr_ledger only carries the foreign keys; resolve identity fields so
    // the picker can disambiguate payments across BMRs (the same enrichment
    // applied to the Record Payment BMR picker). Display-only — the refund
    // eligibility and amount computations above are untouched.
    const ledgers = await getLedgersByIds([...new Set(rows.map((r) => r.bmr_id))]);
    const customers = await getCustomersByIds([...new Set(ledgers.map((l) => l.customer_id))]);
    const bmrNumber = new Map(ledgers.map((l) => [l.bmr_id, l.bmr_number]));
    const customerOfBmr = new Map(ledgers.map((l) => [l.bmr_id, l.customer_id]));
    const customerName = new Map(customers.map((c) => [c.id, c.full_name]));
    return ok(
      rows.map((r) => {
        const ownerId = customerOfBmr.get(r.bmr_id);
        return {
          payment_id: r.id,
          receipt_number: r.receipt_number,
          bmr_id: r.bmr_id,
          amount: r.amount,
          bmr_number: bmrNumber.get(r.bmr_id),
          customer_name: ownerId ? customerName.get(ownerId) ?? null : null,
        };
      })
    );
  } catch (error) {
    const mapped = mapError(error);
    logger.error("search-payments", mapped, { query });
    return fail(error);
  }
}

export type GlobalSearchResolution =
  | { kind: "entity"; href: string }
  | { kind: "results"; href: string };

/**
 * Context-independent global-search resolver used by the header GlobalSearch.
 * Every lookup goes through the existing repositories on the cookie-bound
 * Supabase server client, so the signed-in staff member's RLS visibility is
 * enforced — a record the user cannot see behaves exactly like a nonexistent
 * record. Resolution order (first hit wins):
 *
 *  1. Explicit BMR number ("BMR 100", "BMR#100", "bmr100") → that BMR.
 *  2. Bare number ("100") → exact BMR number when one exists; otherwise the
 *     query continues through normal entity resolution.
 *  3. Customer match (name / phone / NID) → the customer. Customer names take
 *     priority over any BMR a customer may own; a single customer opens the
 *     customer detail page, several customers open the customer list filtered
 *     by the query (never an arbitrarily chosen BMR).
 *  4. Payment-reference match ("RCP-231-0002" style receipt / cheque /
 *     transaction references) and exact plot-number match → a single unique
 *     match of either kind resolves directly; if both kinds match at once the
 *     query is genuinely ambiguous and the grouped /search page decides.
 *  5. Anything else (multi-entity matches, or nothing at all) → the grouped
 *     results page /search?q=…, which renders a clean no-results state when
 *     all groups are empty. The resolver never silently redirects to
 *     /customers.
 */
export async function resolveGlobalSearch(query: string): Promise<ActionResult<GlobalSearchResolution>> {
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  try {
    await requireStaff();
    const q = query.trim().slice(0, 100);
    const searchHref = `/search?q=${encodeURIComponent(q)}`;
    if (!q) return ok({ kind: "results", href: searchHref });

    // 1 + 2. BMR-number intent: explicit "bmr <n>" forms and bare numbers.
    // Both resolve to the exact BMR when a visible one has that number; an
    // unmatched number falls through to normal entity resolution instead of
    // ending the search.
    const bmrNumber = parseBmrNumberQuery(q);
    if (bmrNumber != null) {
      const ledger = await listLedger({ bmrNumber, pageSize: 1 });
      if (ledger.rows.length > 0) {
        return ok({ kind: "entity", href: `/bmrs/${ledger.rows[0].bmr_id}` });
      }
    }

    // 3. Customer priority. Name-like queries resolve to the customer — even
    // when that customer owns several BMRs (which must never be picked
    // arbitrarily).
    const customers = await searchCustomers(q, { pageSize: 6 });
    if (customers.total === 1) {
      return ok({ kind: "entity", href: `/customers/${customers.rows[0].id}` });
    }
    if (customers.total > 1) {
      return ok({ kind: "entity", href: `/customers?q=${encodeURIComponent(q)}` });
    }

    // 4. Payment references vs plot numbers. A reference-like query (letters +
    // separator + alphanumeric segments, e.g. "RCP-231-0002") also matches
    // plot numbers such as "DEMO-101", so both candidates are fetched and
    // whichever kind is uniquely matched wins; when both match the query is
    // ambiguous and goes to the grouped page.
    const paymentLike = /^[A-Za-z0-9]+(?:[-_][A-Za-z0-9]+)+$/.test(q);
    const [payments, properties] = await Promise.all([
      paymentLike ? searchPayments(q, { pageSize: 6 }) : null,
      searchProperties(q, { pageSize: 6 }),
    ]);
    if (payments && payments.total === 1 && properties.total === 0) {
      return ok({ kind: "entity", href: `/financial/payments/${payments.rows[0].id}` });
    }
    if (properties.total === 1 && (!payments || payments.total === 0)) {
      return ok({ kind: "entity", href: `/properties/${properties.rows[0].id}` });
    }

    // 5. Genuinely ambiguous (or empty) → grouped results page.
    return ok({ kind: "results", href: searchHref });
  } catch (error) {
    const mapped = mapError(error);
    logger.error("resolve-global-search", mapped, { query });
    return fail(error);
  }
}

/**
 * "bmr 100" / "BMR#100" / "bmr100" → explicit intent; bare "100" → bare number.
 * BMR numbers are exact text identifiers now, so leading zeros are preserved
 * (never coerced through Number).
 */
function parseBmrNumberQuery(q: string): string | null {
  const explicit = q.match(/^bmr\s*#?\s*(\d+)$/i);
  if (explicit) return explicit[1];
  if (/^\d+$/.test(q)) return q;
  return null;
}

/**
 * Universal Search action — the single entry point for the global header
 * dropdown AND the /search results page. Delegates entirely to
 * runUniversalSearch (engine-owned normalization/scoring/ranking); the UI never
 * touches repositories. requireStaff keeps the action staff-gated and every
 * read stays on the cookie-bound Supabase client (RLS-scoped).
 */
export async function universalSearchAction(
  query: string
): Promise<ActionResult<UniversalSearchResult>> {
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  try {
    await requireStaff();
    const result = await runUniversalSearch(query);
    return ok(result);
  } catch (error) {
    const mapped = mapError(error);
    logger.error("universal-search", mapped, { query });
    return fail(error);
  }
}