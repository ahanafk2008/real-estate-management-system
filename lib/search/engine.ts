/**
 * Pure deterministic search engine for the REMS universal header search.
 *
 * No I/O here: normalization, intent detection, the small controlled synonym
 * dictionary and the deterministic scoring model live in this module so the
 * header dropdown and the /search results page provably share one rule set.
 *
 * Scoring model (conceptual):
 *
 *   Final Score = Σ (Match Strength × Field Weight) × Entity Relevance
 *                 + exact identifier/name boosts
 *                 + prefix boosts
 *                 + multi-token bonus
 *                 + controlled synonym-domain boost
 *
 * Every tier is deterministic; ties break on newest-first (created_at when
 * meaningful) then alphabetical sortKey then id.
 */

import type {
  CandidateRow,
  FieldKind,
  MatchStrength,
  NormalizedIntent,
  NormalizedQuery,
  ScoredRow,
  SearchEntity,
  SearchField,
} from "./types";

// --- Match strength ---------------------------------------------------------

export const STRENGTH_SCORE: Record<MatchStrength, number> = {
  exact: 100,
  prefix: 70,
  token: 50,
  contains: 30,
  fuzzy: 10,
};

const EXACT_IDENTIFIER_BOOST = 25;
const EXACT_NAME_BOOST = 20;
const PREFIX_BOOST = 10;
const MULTI_TOKEN_BONUS = 15;

// --- Normalization ----------------------------------------------------------

/** Normalize one user token to the canonical lower-cased form. */
function normalizeToken(raw: string): string {
  return raw.trim().toLowerCase();
}

/** Digit-run of a value (strips all non-digits). */
export function digitsOnly(value: string): string {
  return value.replace(/\D/g, "");
}

/** Digit-run of a possibly formatted phone (strips spaces, dashes, 880/+). */
export function phoneDigits(value: string): string {
  let digits = digitsOnly(value);
  if (digits.startsWith("880")) digits = digits.slice(3);
  // Symmetry fix: "+8801712345678" -> "1712345678" but "01712345678" kept its
  // leading zero, so the same number typed in either form never compared equal.
  // Strip one leading zero from the domestic form on BOTH stored values and
  // query needles (only for full-length numbers, so short digit runs are safe).
  if (digits.length > 10 && digits.startsWith("0")) digits = digits.slice(1);
  return digits;
}

/** Explicit BMR-number form ("BMR 123", "BMR#123", "bmr-0123") -> number. */
export function explicitBmrNumber(raw: string): number | null {
  const match = raw.match(/^\s*bmr\s*[-#]?\s*0*(\d+)\s*$/i);
  return match ? Number(match[1]) : null;
}

/** Normalize an identifier for separator-insensitive comparison. */
function normalizedIdentifier(value: string): string {
  return value.toLowerCase().replace(/[\s\-_.:/\\]+/g, "");
}

/** "rcp-231-0003", "DEMO-DEED-2025-0001", "BMR-123" style reference tokens. */
const ReferenceLikeToken = /^[a-z]{2,}[-_][a-z0-9]+(?:[-_][a-z0-9]+)*$/i;

export function normalizeQuery(raw: string): NormalizedQuery {
  const trimmed = raw.trim();
  const normalized = trimmed.replace(/\s+/g, " ").toLowerCase();
  const tokens = normalized
    .split(/\s+/)
    .filter((t) => t.length > 0)
    .map(normalizeToken);
  const digitTokens: string[] = [];
  for (const token of tokens) {
    const digits = digitsOnly(token);
    if (digits.length >= 4) digitTokens.push(digits);
  }
  return { raw, trimmed, normalized, tokens, digitTokens, intent: detectIntent(normalized, tokens, digitTokens) };
}

function detectIntent(normalized: string, tokens: string[], digitTokens: string[]): NormalizedIntent {
  if (tokens.length === 0) return "general";
  if (explicitBmrNumber(normalized) != null) return "identifier";

  const onlyDigits = tokens.every((t) => /^\d+$/.test(t));
  if (onlyDigits) {
    // 10+ digit runs look like phones (Bangladesh mobile numbers).
    if (digitTokens.some((d) => d.length >= 10)) return "phone";
    return "numeric";
  }
  if (tokens.length === 1) {
    const t = tokens[0];
    if (ReferenceLikeToken.test(t)) return "identifier";
    if (/^[a-z]+$/.test(t)) return "name";
  }
  // Multi-token: identifier-ish first token -> identifier; all letters -> name.
  if (tokens.every((t) => /^[a-z]+$/.test(t))) return "name";
  if (ReferenceLikeToken.test(tokens[0])) return "identifier";
  if (digitTokens.some((d) => d.length >= 10)) return "phone";
  if (tokens.some((t) => /^\d+$/.test(t))) return "numeric";
  return "general";
}
// --- Intent -> entity relevance (ranking boost, never a hard filter) ---------

const DEFAULT_RELEVANCE = 1;

export const ENTITY_RELEVANCE: Record<NormalizedIntent, Partial<Record<SearchEntity, number>>> = {
  identifier: {
    bmrs: 1.25,
    payments: 1.15,
    land_registrations: 1.1,
    refunds: 1.05,
    settlements: 1.0,
    properties: 1.0,
    customers: 1.0,
  },
  phone: {
    customers: 1.25,
    bmrs: 1.05,
    payments: 1.0,
  },
  numeric: {
    properties: 1.15,
    bmrs: 1.2,
    installments: 1.05,
    payments: 1.05,
    refunds: 1.0,
    settlements: 1.0,
  },
  name: {
    customers: 1.25,
    bmrs: 1.05,
    payments: 1.0,
  },
  general: {},
};

export function entityRelevance(intent: NormalizedIntent, entity: SearchEntity): number {
  return ENTITY_RELEVANCE[intent][entity] ?? DEFAULT_RELEVANCE;
}

// --- Controlled synonyms ----------------------------------------------------

export interface SynonymDomain {
  entity: SearchEntity;
  weight: number;
  label: string;
}

/**
 * Small, intentional REMS terminology dictionary. A term contributes a fixed
 * deterministic boost to the mapped entity domain; it never fabricates a text
 * match. Keys are lower-cased; multi-word keys are matched against the
 * normalized query string.
 */
export const SYNONYM_DOMAINS: Record<string, SynonymDomain[]> = {
  plot: [{ entity: "properties", weight: 0.4, label: "plot number" }],
  property: [{ entity: "properties", weight: 0.4, label: "plot number" }],
  land: [
    { entity: "properties", weight: 0.3, label: "plot number" },
    { entity: "land_registrations", weight: 0.4, label: "land registration" },
  ],
  deed: [{ entity: "land_registrations", weight: 0.4, label: "deed number" }],
  payment: [{ entity: "payments", weight: 0.4, label: "payment" }],
  refund: [{ entity: "refunds", weight: 0.4, label: "refund" }],
  installment: [{ entity: "installments", weight: 0.4, label: "installment" }],
  settlement: [{ entity: "settlements", weight: 0.5, label: "settlement" }],
  "full settlement": [{ entity: "settlements", weight: 0.5, label: "settlement" }],
  "early settlement": [{ entity: "settlements", weight: 0.5, label: "settlement" }],
  registration: [{ entity: "registration_charges", weight: 0.5, label: "registration charge" }],
  "registration charge": [{ entity: "registration_charges", weight: 0.5, label: "registration charge" }],
  "registration fee": [{ entity: "registration_charges", weight: 0.5, label: "registration charge" }],
  "reg charge": [{ entity: "registration_charges", weight: 0.5, label: "registration charge" }],
  "dev charge": [{ entity: "development_charges", weight: 0.5, label: "development charge" }],
  "development charge": [{ entity: "development_charges", weight: 0.5, label: "development charge" }],
  "development fee": [{ entity: "development_charges", weight: 0.5, label: "development charge" }],
  devcharge: [{ entity: "development_charges", weight: 0.5, label: "development charge" }],
  audit: [{ entity: "audit_logs", weight: 0.3, label: "audit log" }],
  "audit log": [{ entity: "audit_logs", weight: 0.4, label: "audit log" }],
};

/**
 * Domain boosts for a query/entity pair. Returns the summed deterministic
 * boost weight plus human labels for matched synonym terms.
 */
export function synonymDomainsForQuery(
  query: NormalizedQuery,
  entity: SearchEntity
): { boost: number; labels: string[] } {
  const matched = new Map<string, SynonymDomain>();
  const add = (key: string) => {
    for (const domain of SYNONYM_DOMAINS[key] ?? []) {
      if (domain.entity === entity && !matched.has(`${domain.label}|${domain.weight}`)) {
        matched.set(`${domain.label}|${domain.weight}`, domain);
      }
    }
  };
  for (const token of query.tokens) {
    if (SYNONYM_DOMAINS[token]) add(token);
  }
  for (const key of Object.keys(SYNONYM_DOMAINS)) {
    if (key.includes(" ") && query.normalized.includes(key)) add(key);
  }
  let boost = 0;
  const labels: string[] = [];
  for (const domain of matched.values()) {
    boost += domain.weight;
    if (!labels.includes(domain.label)) labels.push(domain.label);
  }
  return { boost, labels };
}
// --- Deterministic match ladder ---------------------------------------------
//
// Per field value, a query needle is classified into exactly one strength tier:
//   exact  — the whole value equals the whole normalized query
//   prefix — the value starts with the query
//   token  — a word inside the value equals (or starts with) a query token,
//            or a digit-run identity match on identifier fields
//   contains — the value contains the query but no stronger tier matched
//   fuzzy  — ordered subsequence match (text fields only, deliberately weak)
//
// The full normalized query is evaluated at scope 1; each individual token at
// scope 0.5. The strongest (strength, scope) pair wins for the field.

const WORD_SPLIT = /[\s\-_./,()'"\\]+/;

export interface FieldMatch {
  strength: MatchStrength;
  /** 1 when the whole normalized query matched; 0.5 for a single-token match. */
  scope: number;
}

function bestMatch(a: FieldMatch | null, b: FieldMatch | null): FieldMatch | null {
  if (!a) return b;
  if (!b) return a;
  const sa = STRENGTH_SCORE[a.strength];
  const sb = STRENGTH_SCORE[b.strength];
  if (sa !== sb) return sa > sb ? a : b;
  return a.scope >= b.scope ? a : b;
}

function strongest(candidates: MatchStrength[]): MatchStrength | null {
  let best: MatchStrength | null = null;
  for (const c of candidates) {
    if (best === null || STRENGTH_SCORE[c] > STRENGTH_SCORE[best]) best = c;
  }
  return best;
}

/** Ordered subsequence containment ("fzma" ⊆ "fatema akter"). Weak by design. */
function isSubsequence(needle: string, value: string): boolean {
  if (needle.length === 0) return false;
  let i = 0;
  for (const ch of value) {
    if (ch === needle[i]) i += 1;
    if (i === needle.length) return true;
  }
  return false;
}

function textLadder(value: string, needle: string, allowFuzzy: boolean): MatchStrength | null {
  if (!needle) return null;
  if (value === needle) return "exact";
  if (value.startsWith(needle)) return "prefix";
  const words = value.split(WORD_SPLIT).filter(Boolean);
  if (words.some((w) => w === needle)) return "token";
  if (needle.length >= 2 && words.some((w) => w.startsWith(needle))) return "token";
  if (needle.length >= 2 && value.includes(needle)) return "contains";
  if (allowFuzzy && needle.length >= 3 && isSubsequence(needle, value)) return "fuzzy";
  return null;
}

function evaluateNeedle(
  raw: string | number | null | undefined,
  kind: FieldKind,
  needle: string,
  allowFuzzy: boolean
): MatchStrength | null {
  if (raw == null) return null;
  const value = String(raw).trim().toLowerCase();
  if (!value || !needle) return null;

  if (kind === "phone") {
    // Formatted phones ("+880 1712-345678", "01712-345678") compare on their
    // digit runs so the stored value is never mutated.
    const v = phoneDigits(value);
    const n = phoneDigits(needle);
    if (!n) return null;
    if (v === n) return "exact";
    if (n.length >= 6 && v.startsWith(n)) return "prefix";
    if (n.length >= 6 && v.includes(n)) return "contains";
    return null;
  }

  if (kind === "identifier") {
    // Separator-insensitive: "RCP-231-0002" ≡ "rcp2310002". A digit-run
    // identity ("DEMO-103" digits ≡ "103") stays at token tier — it must not
    // beat an identifier prefix/exact of another record.
    const v = normalizedIdentifier(value);
    const n = normalizedIdentifier(needle);
    const candidates: MatchStrength[] = [];
    if (n) {
      if (v === n) candidates.push("exact");
      if (v.startsWith(n)) candidates.push("prefix");
      if (v.includes(n)) candidates.push("contains");
    }
    const vDigits = digitsOnly(value);
    const nDigits = digitsOnly(needle);
    if (nDigits.length >= 3 && vDigits === nDigits) candidates.push("token");
    return strongest(candidates);
  }

  if (kind === "number") {
    const n = digitsOnly(needle);
    if (!n) return null;
    const vDigits = digitsOnly(value);
    if (value === n || vDigits === n) return "exact";
    if (value.startsWith(n)) return "prefix";
    if (n.length >= 2 && vDigits.startsWith(n)) return "prefix";
    if (n.length >= 2 && value.includes(n)) return "contains";
    return null;
  }

  return textLadder(value, needle, allowFuzzy);
}

function evaluateField(
  value: string | number | null | undefined,
  field: SearchField,
  query: NormalizedQuery
): FieldMatch | null {
  if (value == null) return null;
  const full = evaluateNeedle(value, field.kind, query.normalized, true);
  let best: FieldMatch | null = full ? { strength: full, scope: 1 } : null;
  for (const token of query.tokens) {
    const m = evaluateNeedle(value, field.kind, token, false);
    if (m) best = bestMatch(best, { strength: m, scope: 0.5 });
  }
  return best;
}
// --- Deterministic scoring ---------------------------------------------------
//
//   Final Score = Σ (Match Strength × Field Weight × Scope)
//                 + exact identifier / name / prefix boosts
//                 + multi-token coverage bonus
//   × Entity Relevance (intent) + controlled synonym boost
//
// Returns null when the row matches nothing (score ≤ 0) — the caller drops it.

export function scoreRow(
  row: CandidateRow,
  fields: SearchField[],
  query: NormalizedQuery,
  entity: SearchEntity
): ScoredRow | null {
  if (query.tokens.length === 0) return null;

  let raw = 0;
  const reasons: string[] = [];
  let exactIdentifier = false;
  let exactPrimaryText = false;
  let fullQueryPrefix = false;
  const matchedTokens = new Set<string>();

  for (const field of fields) {
    const match = evaluateField(row.values[field.key], field, query);
    if (!match) continue;
    raw += STRENGTH_SCORE[match.strength] * field.weight * match.scope;
    reasons.push(`Matched: ${field.label} (${match.strength})`);
    // Boosts only apply to whole-query matches: a single token ("103" inside
    // "Fatema 103") must not earn an exact-identifier boost on its own.
    if (match.scope === 1 && match.strength === "exact") {
      if (field.kind === "text") {
        if (field.weight >= 0.6) exactPrimaryText = true;
      } else {
        exactIdentifier = true;
      }
    }
    if (match.scope === 1 && match.strength === "prefix") fullQueryPrefix = true;
  }

  // Distinct query-token coverage across ALL fields (multi-token reward).
  for (const token of new Set(query.tokens)) {
    for (const field of fields) {
      if (evaluateNeedle(row.values[field.key], field.kind, token, false)) {
        matchedTokens.add(token);
        break;
      }
    }
  }

  if (raw <= 0) return null;

  let score = raw;
  if (exactIdentifier) score += EXACT_IDENTIFIER_BOOST;
  else if (exactPrimaryText) score += EXACT_NAME_BOOST;
  else if (fullQueryPrefix) score += PREFIX_BOOST;

  const distinctTokens = new Set(query.tokens).size;
  if (distinctTokens >= 2 && matchedTokens.size === distinctTokens) score += MULTI_TOKEN_BONUS;

  score *= entityRelevance(query.intent, entity);
  const synonyms = synonymDomainsForQuery(query, entity);
  if (synonyms.boost > 0) score += synonyms.boost * 10;

  return {
    ...row,
    score: Math.round(score * 100) / 100,
    reasons,
    matchedTokens: matchedTokens.size,
  };
}

/**
 * Deterministic ordering: score desc, then newest-first (createdAt when the
 * domain provides it), then the domain sortKey, then id. Never depends on
 * database/query completion order.
 */
export function rankScored(rows: ScoredRow[]): ScoredRow[] {
  return [...rows].sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const at = a.createdAt ?? "";
    const bt = b.createdAt ?? "";
    if (at !== bt) return at < bt ? 1 : -1;
    if (a.sortKey !== b.sortKey) return a.sortKey.localeCompare(b.sortKey);
    return a.id.localeCompare(b.id);
  });
}

