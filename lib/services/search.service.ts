import { normalizeQuery, rankScored, scoreRow } from "@/lib/search/engine";
import type {
  ScoredRow,
  SearchEntity,
  SearchField,
  SearchGroup,
  UniversalSearchResult,
  UniversalSearchRow,
} from "@/lib/search/types";
import { fetchSearchCandidates, type SearchCandidate } from "@/lib/repositories/globalSearch.repository";

/**
 * Orchestration layer for the Universal Search used by BOTH the header dropdown
 * and the /search results page — one engine, one rule set, one bound.
 *
 *   normalizeQuery  -> repository candidate retrieval (bounded, RLS-scoped)
 *                   -> scoreRow (pure engine) -> rankScored (pure engine)
 *                   -> grouped, capped results
 *
 * All scoring/ranking comes from lib/search/engine.ts; this module never
 * re-ranks. The repository stays data-access only.
 */

/** Header-lightweight per-group result cap (also used by the /search page). */
export const UNIVERSAL_SEARCH_GROUP_CAP = 8;

/** Display groups in fixed presentation order with their list-route "all" hrefs. */
const GROUP_ORDER: { entity: SearchEntity; title: string; allHref: string }[] = [
  { entity: "customers", title: "Customers", allHref: "/customers" },
  { entity: "bmrs", title: "BMR Accounts", allHref: "/bmrs" },
  { entity: "properties", title: "Properties", allHref: "/properties" },
  { entity: "payments", title: "Payments", allHref: "/financial/payments" },
  { entity: "installments", title: "Installments", allHref: "/financial/installments" },
  { entity: "development_charges", title: "Development Charges", allHref: "/financial/dev-charges" },
  { entity: "registration_charges", title: "Registration Charges", allHref: "/financial/registration-charges" },
  { entity: "refunds", title: "Refunds", allHref: "/financial/refunds" },
  { entity: "settlements", title: "Settlements", allHref: "/financial/settlements" },
  { entity: "land_registrations", title: "Land Registration", allHref: "/land-registration" },
  { entity: "audit_logs", title: "Audit Logs", allHref: "/audit-logs" },
];

/**
 * Explicit searchable-field configuration per entity. Keys map onto the
 * CandidateRow.values produced by the repository; kinds drive the engine's
 * field-aware match ladder. Identity fields only — no financial internals.
 */
const SEARCH_FIELDS: Record<SearchEntity, SearchField[]> = {
  customers: [
    { key: "full_name", label: "Name", weight: 1, kind: "text" },
    { key: "phone", label: "Phone", weight: 0.8, kind: "phone" },
    { key: "phone_other", label: "Other phone", weight: 0.5, kind: "phone" },
    { key: "nid", label: "NID", weight: 0.6, kind: "identifier" },
  ],
  bmrs: [
    { key: "bmr_number", label: "BMR number", weight: 1, kind: "number" },
    { key: "customer_name", label: "Customer", weight: 0.8, kind: "text" },
    { key: "project_name", label: "Project", weight: 0.5, kind: "text" },
    { key: "plot_numbers", label: "Plot", weight: 0.6, kind: "identifier" },
  ],
  properties: [
    { key: "plot_number", label: "Plot number", weight: 1, kind: "identifier" },
    { key: "project_name", label: "Project", weight: 0.5, kind: "text" },
  ],
  payments: [
    { key: "receipt_number", label: "Receipt", weight: 1, kind: "identifier" },
    { key: "transaction_reference", label: "Transaction reference", weight: 0.9, kind: "identifier" },
    { key: "cheque_number", label: "Cheque number", weight: 0.8, kind: "identifier" },
    { key: "bmr_number", label: "BMR number", weight: 0.7, kind: "number" },
    { key: "customer_name", label: "Customer", weight: 0.5, kind: "text" },
  ],
  installments: [
    { key: "installment_no", label: "Installment no.", weight: 0.9, kind: "number" },
    { key: "bmr_number", label: "BMR number", weight: 1, kind: "number" },
    { key: "customer_name", label: "Customer", weight: 0.6, kind: "text" },
  ],
  development_charges: [
    { key: "label", label: "Label", weight: 0.9, kind: "text" },
    { key: "bmr_number", label: "BMR number", weight: 1, kind: "number" },
    { key: "customer_name", label: "Customer", weight: 0.6, kind: "text" },
    { key: "description", label: "Description", weight: 0.4, kind: "text" },
  ],
  registration_charges: [
    { key: "charge_type", label: "Charge type", weight: 0.9, kind: "text" },
    { key: "description", label: "Description", weight: 0.4, kind: "text" },
    { key: "bmr_number", label: "BMR number", weight: 1, kind: "number" },
    { key: "customer_name", label: "Customer", weight: 0.6, kind: "text" },
  ],
  refunds: [
    { key: "cheque_number", label: "Cheque number", weight: 0.9, kind: "identifier" },
    { key: "transaction_reference", label: "Transaction reference", weight: 1, kind: "identifier" },
    { key: "bmr_number", label: "BMR number", weight: 0.7, kind: "number" },
    { key: "customer_name", label: "Customer", weight: 0.5, kind: "text" },
  ],
  settlements: [
    { key: "bmr_number", label: "BMR number", weight: 1, kind: "number" },
    { key: "customer_name", label: "Customer", weight: 0.6, kind: "text" },
  ],
  land_registrations: [
    { key: "deed_number", label: "Deed number", weight: 1, kind: "identifier" },
    { key: "purchaser_name", label: "Purchaser", weight: 0.8, kind: "text" },
    { key: "seller_name", label: "Seller", weight: 0.6, kind: "text" },
    { key: "bmr_number", label: "BMR number", weight: 0.7, kind: "number" },
    { key: "customer_name", label: "Customer", weight: 0.4, kind: "text" },
  ],
  audit_logs: [
    { key: "action", label: "Action", weight: 0.9, kind: "text" },
    { key: "entity_type", label: "Entity", weight: 0.7, kind: "text" },
    { key: "summary", label: "Summary", weight: 1, kind: "text" },
  ],
};

function emptyResult(rawQuery: string): UniversalSearchResult {
  const query = normalizeQuery(rawQuery);
  return {
    query: rawQuery,
    normalizedQuery: query.normalized,
    intent: query.intent,
    groups: [],
    total: 0,
    truncated: false,
  };
}

/**
 * Run the universal search: identical behavior for the header dropdown and the
 * /search page (same normalization, intent, scoring, ranking, grouping, caps).
 * Database failures propagate — they must never surface as "no results".
 */
export async function runUniversalSearch(
  rawQuery: string,
  options: { perGroupCap?: number } = {}
): Promise<UniversalSearchResult> {
  const cap = Math.max(1, Math.min(20, Math.floor(options.perGroupCap ?? UNIVERSAL_SEARCH_GROUP_CAP)));
  const query = normalizeQuery(rawQuery);
  if (query.tokens.length === 0) return emptyResult(rawQuery);

  const candidates = await fetchSearchCandidates(query);
  if (candidates.length === 0) {
    return { ...emptyResult(rawQuery), normalizedQuery: query.normalized, intent: query.intent };
  }

  const byKey = new Map<string, SearchCandidate>();
  for (const candidate of candidates) byKey.set(`${candidate.entity}:${candidate.row.id}`, candidate);

  const groups: SearchGroup[] = [];
  let total = 0;
  let truncated = false;

  for (const group of GROUP_ORDER) {
    const fields = SEARCH_FIELDS[group.entity];
    const scored: ScoredRow[] = [];
    for (const candidate of candidates) {
      if (candidate.entity !== group.entity) continue;
      const result = scoreRow(candidate.row, fields, query, group.entity);
      if (result) scored.push(result);
    }
    if (scored.length === 0) continue;

    const ranked = rankScored(scored);
    total += ranked.length;
    if (ranked.length > cap) truncated = true;

    const rows: UniversalSearchRow[] = ranked.slice(0, cap).map((r) => {
      const candidate = byKey.get(`${group.entity}:${r.id}`);
      return {
        id: r.id,
        href: candidate?.href ?? "#",
        title: candidate?.title ?? r.sortKey,
        meta: candidate?.meta ?? null,
        reasons: r.reasons,
        score: r.score,
      };
    });
    groups.push({
      entity: group.entity,
      title: group.title,
      rows,
      total: ranked.length,
      allHref: group.allHref,
    });
  }

  return {
    query: rawQuery,
    normalizedQuery: query.normalized,
    intent: query.intent,
    groups,
    total,
    truncated,
  };
}


