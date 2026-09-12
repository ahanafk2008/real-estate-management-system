/**
 * Shared types for the REMS universal header search.
 *
 * One engine, one rule set. The header search and the /search results page
 * both consume `runUniversalSearch` and therefore always use identical
 * normalization, intent, scoring and bounding rules regardless of the current
 * route.
 */

export type SearchEntity =
  | "customers"
  | "bmrs"
  | "properties"
  | "payments"
  | "installments"
  | "development_charges"
  | "registration_charges"
  | "refunds"
  | "settlements"
  | "land_registrations"
  | "audit_logs";

/** Broad user-intent buckets detected from the normalized query. */
export type NormalizedIntent = "identifier" | "phone" | "numeric" | "name" | "general";

/** Deterministic match-strength hierarchy (exact always beats weaker tiers). */
export type MatchStrength = "exact" | "prefix" | "token" | "contains" | "fuzzy";

/** How a searchable field participates in matching. */
export type FieldKind = "text" | "number" | "phone" | "identifier";

export interface NormalizedQuery {
  /** Original user-entered text (kept for UI display). */
  raw: string;
  /** Trimmed original text. */
  trimmed: string;
  /** Lower-cased, whitespace-collapsed text. */
  normalized: string;
  /** Normalized tokens (lower-cased). */
  tokens: string[];
  /** Tokens reduced to digits only, when the token is digit-like. */
  digitTokens: string[];
  intent: NormalizedIntent;
}

export interface SearchField {
  /** Key into a CandidateRow.values map. */
  key: string;
  /** Human label used for "Matched: …" reasons. */
  label: string;
  /** Relative importance of the field (0..1). */
  weight: number;
  kind: FieldKind;
}

/** Searchable values of one candidate record, keyed by SearchField.key. */
export interface CandidateRow {
  id: string;
  /** Deterministic tie-break metadata (e.g. full_name, plot_number). */
  sortKey: string;
  /** Optional newest-first tie-break (audit created_at, payment date). */
  createdAt?: string;
  values: RowMatchValues;
}

export type RowMatchValues = Record<string, string | number | null | undefined>;

export interface ScoredRow extends CandidateRow {
  score: number;
  reasons: string[];
  matchedTokens: number;
}

export interface UniversalSearchRow {
  id: string;
  href: string;
  title: string;
  meta: string | null;
  reasons: string[];
  score: number;
}

export interface SearchGroup {
  entity: SearchEntity;
  title: string;
  rows: UniversalSearchRow[];
  /** Number of matches in this group before the per-group cap. */
  total: number;
  /** Destination for "View all <entity>" links. */
  allHref: string;
}

export interface UniversalSearchResult {
  /** Original user-entered query, preserved for display. */
  query: string;
  normalizedQuery: string;
  intent: NormalizedIntent;
  groups: SearchGroup[];
  total: number;
  /** True when at least one group was truncated to the per-group cap. */
  truncated: boolean;
}