import { createClient } from "@/lib/supabase/server";
import { digitsOnly, explicitBmrNumber } from "@/lib/search/engine";
import type { CandidateRow, NormalizedQuery, SearchEntity } from "@/lib/search/types";
import { matchPattern, throwOnError } from "./common";
import { getCustomersByIds } from "./customer.repository";
import { getProjectsByIds } from "./project.repository";
import { getLedgersByIds } from "./ledger.repository";
import { listActiveSettlements } from "./settlement.repository";
import { searchLandRegistrations } from "./landRegistration.repository";
import { listAuditLogs } from "./audit.repository";

/**
 * Data-access layer for the Universal Search (header dropdown + /search page).
 *
 * Rules kept here:
 *  - Every query runs on the cookie-bound authenticated server client, so the
 *    signed-in user's RLS visibility is authoritative (no service-role client,
 *    no new RPCs, no schema/RLS changes). A record the user cannot select
 *    simply never becomes a candidate.
 *  - Candidate sets are BOUNDED server-side per axis (never full-table scans
 *    filtered in JS). The pure engine in lib/search/engine.ts does all scoring;
 *    this module only fetches plausible candidates and enough display fields.
 *  - User text inside PostgREST or=(...) logic trees is always wrapped as a
 *    QUOTED literal (doubling embedded quotes — the same convention as
 *    searchPayments/searchRefunds/listAuditLogs), so `,`, `(`, `)`, `"` and `'`
 *    in a query cannot corrupt the tree; `%`/`_` keep ILIKE wildcard semantics.
 *  - No financial internals are selected or exposed: candidates carry identity
 *    fields only (amounts, balances and ledger figures are never fetched here).
 */

export interface SearchCandidate {
  entity: SearchEntity;
  /** Values for the pure engine's field-kind-aware scoring. */
  row: CandidateRow;
  title: string;
  meta: string | null;
  /** Existing destination route (never a new page). */
  href: string;
}

/** Per-entity candidate cap — small, bounded sets for the pure engine to score. */
const CANDIDATE_LIMIT = 12;
/** Cap for id-axis prefilter lookups (customer/project/plot id resolution). */
const ID_AXIS_LIMIT = 20;

/** Escape a user pattern for use as a quoted PostgREST or=(...) literal. */
function quotedOrPattern(query: string): string {
  return `"${matchPattern(query).replace(/"/g, '""')}"`;
}

/** Explicit BMR-number intent ("bmr 100"/"bmr#100") or a bare numeric query. */
function numericBmrQuery(query: NormalizedQuery): string | null {
  const explicit = explicitBmrNumber(query.trimmed);
  if (explicit != null) return explicit;
  return /^\d+$/.test(query.trimmed) ? query.trimmed : null;
}

/** Letter-bearing tokens usable as text prefilter patterns (bounded to two). */
function letterTokens(query: NormalizedQuery): string[] {
  return query.tokens.filter((t) => /[a-z]/.test(t) && t.length >= 3).slice(0, 2);
}

/** Bare numeric tokens (e.g. the "103" of "Fatema 103"). */
function numericTokens(query: NormalizedQuery): string[] {
  return query.tokens.filter((t) => /^\d+$/.test(t)).slice(0, 2);
}

function joinMeta(parts: Array<string | null | undefined>): string | null {
  return parts.filter((p): p is string => Boolean(p && p.trim())).join(" · ") || null;
}

// --- Customers ---------------------------------------------------------------

/**
 * Digit-normalized phone-axis patterns. The raw literal cannot ILIKE-match a
 * differently formatted phone ("+880 1711 000003" vs stored "01711000003"),
 * so the prefilter also probes the digit runs in the engine's canonical forms
 * (strip 880, restore the domestic leading zero). Bounded — never full scans.
 */
function phoneAxisPatterns(query: NormalizedQuery): string[] {
  const patterns = new Set<string>([query.trimmed]);
  const add = (digits: string) => {
    if (digits.length < 6) return;
    patterns.add(digits);
    patterns.add("0" + digits);
    patterns.add(digits.replace(/^0/, ""));
    if (digits.startsWith("880") && digits.length > 3) {
      const domestic = digits.slice(3);
      patterns.add(domestic);
      patterns.add("0" + domestic);
    }
  };
  add(digitsOnly(query.trimmed));
  for (const token of query.digitTokens) add(token);
  return [...patterns].filter((p) => p.length >= 6).slice(0, 6);
}

/** Distinct customer ids matched by the query's phone axis (raw ILIKE). */
async function customerIdsByPhone(
  supabase: Awaited<ReturnType<typeof createClient>>,
  query: NormalizedQuery
): Promise<string[]> {
  const ids = new Set<string>();
  for (const pattern of phoneAxisPatterns(query)) {
    const { data, error } = await supabase
      .from("customer_phone_numbers")
      .select("customer_id")
      .ilike("phone_number", matchPattern(pattern))
      .limit(ID_AXIS_LIMIT);
    if (error) throwOnError(error);
    for (const r of data ?? []) ids.add(r.customer_id);
    if (ids.size >= ID_AXIS_LIMIT) break;
  }
  return [...ids];
}

/** Distinct live customer ids whose full_name matches any of the patterns. */
async function customerIdsByName(
  supabase: Awaited<ReturnType<typeof createClient>>,
  patterns: string[]
): Promise<string[]> {
  if (patterns.length === 0) return [];
  const ids = new Set<string>();
  for (const pattern of patterns) {
    const { data, error } = await supabase
      .from("customers")
      .select("id")
      .ilike("full_name", matchPattern(pattern))
      .is("deleted_at", null)
      .limit(ID_AXIS_LIMIT);
    if (error) throwOnError(error);
    for (const row of data ?? []) ids.add(row.id);
    if (ids.size >= ID_AXIS_LIMIT) break;
  }
  return [...ids];
}

async function phonesForCustomers(
  supabase: Awaited<ReturnType<typeof createClient>>,
  customerIds: string[]
): Promise<Map<string, string[]>> {
  if (customerIds.length === 0) return new Map();
  const { data, error } = await supabase
    .from("customer_phone_numbers")
    .select("customer_id, phone_number, is_primary")
    .in("customer_id", customerIds)
    .order("is_primary", { ascending: false })
    .order("created_at");
  if (error) throwOnError(error);
  const map = new Map<string, string[]>();
  for (const p of data ?? []) {
    const list = map.get(p.customer_id) ?? [];
    list.push(p.phone_number);
    map.set(p.customer_id, list);
  }
  return map;
}

export async function fetchCustomerCandidates(query: NormalizedQuery): Promise<SearchCandidate[]> {
  const orPattern = quotedOrPattern(query.trimmed);
  const supabase = await createClient();

  const phoneIds = await customerIdsByPhone(supabase, query);
  const orParts = [`full_name.ilike.${orPattern}`, `nid.ilike.${orPattern}`];
  if (phoneIds.length > 0) orParts.push(`id.in.(${phoneIds.join(",")})`);

  const { data, error } = await supabase
    .from("customers")
    .select("id, full_name, nid, phone, created_at")
    .is("deleted_at", null)
    .or(orParts.join(","))
    .order("full_name")
    .order("id")
    .limit(CANDIDATE_LIMIT);
  if (error) throwOnError(error);
  const rows = data ?? [];
  if (rows.length === 0) return [];

  const phoneMap = await phonesForCustomers(supabase, rows.map((r) => r.id));
  return rows.map((c): SearchCandidate => {
    const stored: string[] = phoneMap.get(c.id) ?? (c.phone ? [c.phone] : []);
    const primary = stored[0] ?? c.phone ?? null;
    const others = stored.slice(1).join(" ") || null;
    const row: CandidateRow = {
      id: c.id,
      sortKey: c.full_name,
      values: { full_name: c.full_name, nid: c.nid, phone: primary, phone_other: others },
    };
    return {
      entity: "customers",
      row,
      title: c.full_name,
      meta: joinMeta([primary, c.nid]),
      href: `/customers/${c.id}`,
    };
  });
}

// --- BMR accounts ------------------------------------------------------------

/**
 * BMR axes: exact BMR number ("bmr 100"/"100"), customer name (full query AND
 * individual letter tokens so "Fatema 103" reaches the BMRs of "Fatema …"),
 * project name, and linked plot numbers ("103" -> properties -> bmr_properties).
 */
export async function fetchBmrCandidates(query: NormalizedQuery): Promise<SearchCandidate[]> {
  const supabase = await createClient();
  const bmrIds = new Set<string>();

  const bmrNumber = numericBmrQuery(query);
  if (bmrNumber != null) {
    const { data, error } = await supabase
      .from("bmr_accounts")
      .select("id")
      .eq("bmr_number", bmrNumber)
      .limit(ID_AXIS_LIMIT);
    if (error) throwOnError(error);
    for (const b of data ?? []) bmrIds.add(b.id);
  }

  const customerIds = await customerIdsByName(supabase, [query.trimmed, ...letterTokens(query)]);
  if (customerIds.length > 0) {
    const { data, error } = await supabase
      .from("bmr_accounts")
      .select("id")
      .in("customer_id", customerIds)
      .limit(ID_AXIS_LIMIT);
    if (error) throwOnError(error);
    for (const b of data ?? []) bmrIds.add(b.id);
  }

  const projectNameIds = new Set<string>();
  for (const pattern of [query.trimmed, ...letterTokens(query)]) {
    const { data, error } = await supabase
      .from("projects")
      .select("id")
      .ilike("name", matchPattern(pattern))
      .is("deleted_at", null)
      .limit(ID_AXIS_LIMIT);
    if (error) throwOnError(error);
    for (const p of data ?? []) projectNameIds.add(p.id);
    if (projectNameIds.size >= ID_AXIS_LIMIT) break;
  }
  if (projectNameIds.size > 0) {
    const { data, error } = await supabase
      .from("bmr_accounts")
      .select("id")
      .in("project_id", [...projectNameIds])
      .limit(ID_AXIS_LIMIT);
    if (error) throwOnError(error);
    for (const b of data ?? []) bmrIds.add(b.id);
  }

  const plotPropertyIds = new Set<string>();
  for (const pattern of [query.trimmed, ...numericTokens(query)]) {
    const { data, error } = await supabase
      .from("properties")
      .select("id")
      .ilike("plot_number", matchPattern(pattern))
      .is("deleted_at", null)
      .limit(ID_AXIS_LIMIT);
    if (error) throwOnError(error);
    for (const p of data ?? []) plotPropertyIds.add(p.id);
    if (plotPropertyIds.size >= ID_AXIS_LIMIT) break;
  }
  if (plotPropertyIds.size > 0) {
    const { data, error } = await supabase
      .from("bmr_properties")
      .select("bmr_id")
      .in("property_id", [...plotPropertyIds])
      .limit(ID_AXIS_LIMIT);
    if (error) throwOnError(error);
    for (const b of data ?? []) bmrIds.add(b.bmr_id);
  }

  return buildBmrCandidates(supabase, [...bmrIds]);
}

/** Shared tail of the BMR axis: bounded rows + batched name/plot enrichment. */
async function buildBmrCandidates(
  supabase: Awaited<ReturnType<typeof createClient>>,
  ids: string[]
): Promise<SearchCandidate[]> {
  if (ids.length === 0) return [];
  const { data, error } = await supabase
    .from("bmr_accounts")
    .select("id, bmr_number, customer_id, project_id, created_at")
    .in("id", ids)
    .order("bmr_number", { ascending: false })
    .limit(CANDIDATE_LIMIT);
  if (error) throwOnError(error);
  const bmrRows = data ?? [];
  if (bmrRows.length === 0) return [];

  // Batched enrichment: customer/project names and linked plot numbers.
  const [customers, projects, links] = await Promise.all([
    getCustomersByIds([...new Set(bmrRows.map((b) => b.customer_id))]),
    getProjectsByIds([...new Set(bmrRows.map((b) => b.project_id))]),
    (async () => {
      const { data, error } = await supabase
        .from("bmr_properties")
        .select("bmr_id, property_id")
        .in("bmr_id", bmrRows.map((b) => b.id));
      if (error) throwOnError(error);
      return data ?? [];
    })(),
  ]);
  const customerName = new Map(customers.map((c) => [c.id, c.full_name]));
  const projectName = new Map(projects.map((p) => [p.id, p.name]));
  const plotByBmr = new Map<string, string[]>();
  const propertyIds = [...new Set(links.map((l) => l.property_id))];
  if (propertyIds.length > 0) {
    const { data, error } = await supabase
      .from("properties")
      .select("id, plot_number")
      .in("id", propertyIds);
    if (error) throwOnError(error);
    const plotOf = new Map((data ?? []).map((p) => [p.id, p.plot_number]));
    for (const l of links) {
      const plot = plotOf.get(l.property_id);
      if (plot) plotByBmr.set(l.bmr_id, [...(plotByBmr.get(l.bmr_id) ?? []), plot]);
    }
  }

  return bmrRows.map((b): SearchCandidate => {
    const name = customerName.get(b.customer_id) ?? null;
    const project = projectName.get(b.project_id) ?? null;
    const plots = plotByBmr.get(b.id) ?? [];
    const row: CandidateRow = {
      id: b.id,
      sortKey: String(b.bmr_number),
      createdAt: b.created_at,
      values: {
        bmr_number: b.bmr_number,
        customer_name: name,
        project_name: project,
        plot_numbers: plots.join(" ") || null,
      },
    };
    return {
      entity: "bmrs",
      row,
      title: `BMR ${b.bmr_number}`,
      meta: joinMeta([name, project, plots[0] ? `Plot ${plots[0]}` : null]),
      href: `/bmrs/${b.id}`,
    };
  });
}

/**
 * BMR ids reached by the query's numeric (BMR-number) and customer-name axes —
 * the shared lookup behind the financial entities (payments, installments,
 * charges, refunds), whose rows hang off a BMR account.
 */
async function bmrIdsByNumberOrCustomer(
  supabase: Awaited<ReturnType<typeof createClient>>,
  query: NormalizedQuery
): Promise<string[]> {
  const ids = new Set<string>();
  const bmrNumber = numericBmrQuery(query);
  if (bmrNumber != null) {
    const { data, error } = await supabase
      .from("bmr_accounts")
      .select("id")
      .eq("bmr_number", bmrNumber)
      .limit(ID_AXIS_LIMIT);
    if (error) throwOnError(error);
    for (const b of data ?? []) ids.add(b.id);
  }
  const customerIds = await customerIdsByName(supabase, [query.trimmed, ...letterTokens(query)]);
  if (customerIds.length > 0) {
    const { data, error } = await supabase
      .from("bmr_accounts")
      .select("id")
      .in("customer_id", customerIds)
      .limit(ID_AXIS_LIMIT);
    if (error) throwOnError(error);
    for (const b of data ?? []) ids.add(b.id);
  }
  return [...ids];
}

/** BMR number + customer name for arbitrary bmr_ids (batched, bounded). */
async function bmrIdentityFor(
  bmrIds: string[]
): Promise<Map<string, { bmr_number: string | null; customer_name: string | null }>> {
  if (bmrIds.length === 0) return new Map();
  const ledgers = await getLedgersByIds(bmrIds);
  const customers = await getCustomersByIds([...new Set(ledgers.map((l) => l.customer_id))]);
  const customerName = new Map(customers.map((c) => [c.id, c.full_name]));
  const identity = new Map<string, { bmr_number: string | null; customer_name: string | null }>();
  for (const l of ledgers) {
    identity.set(l.bmr_id, {
      bmr_number: l.bmr_number,
      customer_name: customerName.get(l.customer_id) ?? null,
    });
  }
  return identity;
}

// --- Properties ---------------------------------------------------------------

export async function fetchPropertyCandidates(query: NormalizedQuery): Promise<SearchCandidate[]> {
  const supabase = await createClient();
  const plotIds = new Set<string>();
  for (const pattern of [query.trimmed, ...numericTokens(query)]) {
    const { data, error } = await supabase
      .from("properties")
      .select("id")
      .ilike("plot_number", matchPattern(pattern))
      .is("deleted_at", null)
      .limit(ID_AXIS_LIMIT);
    if (error) throwOnError(error);
    for (const p of data ?? []) plotIds.add(p.id);
    if (plotIds.size >= ID_AXIS_LIMIT) break;
  }

  const projectScoped = new Set<string>();
  for (const pattern of [query.trimmed, ...letterTokens(query)]) {
    const { data, error } = await supabase
      .from("projects")
      .select("id")
      .ilike("name", matchPattern(pattern))
      .is("deleted_at", null)
      .limit(ID_AXIS_LIMIT);
    if (error) throwOnError(error);
    for (const p of data ?? []) projectScoped.add(p.id);
    if (projectScoped.size >= ID_AXIS_LIMIT) break;
  }

  const idSets = new Set<string>([...plotIds, ...projectScoped]);
  if (idSets.size === 0) return [];
  const { data, error } = await supabase
    .from("properties")
    .select("id, plot_number, project_id, status, created_at")
    .is("deleted_at", null)
    .in("id", [...idSets])
    .order("plot_number")
    .order("id")
    .limit(CANDIDATE_LIMIT);
  if (error) throwOnError(error);
  const rows = data ?? [];
  if (rows.length === 0) return [];

  const { data: projects, error: projectError } = await supabase
    .from("projects")
    .select("id, name")
    .in("id", [...new Set(rows.map((r) => r.project_id))]);
  if (projectError) throwOnError(projectError);
  const projectName = new Map((projects ?? []).map((p) => [p.id, p.name]));

  return rows.map((p): SearchCandidate => {
    const name = projectName.get(p.project_id) ?? null;
    const row: CandidateRow = {
      id: p.id,
      sortKey: p.plot_number,
      createdAt: p.created_at,
      values: { plot_number: p.plot_number, project_name: name },
    };
    return {
      entity: "properties",
      row,
      title: `Plot ${p.plot_number}`,
      meta: joinMeta([name, p.status]),
      href: `/properties/${p.id}`,
    };
  });
}

// --- Payments ------------------------------------------------------------------

/**
 * Payment axes: receipt / cheque / transaction reference (single-table quoted
 * or-tree), plus the BMR identity axes (BMR number + customer name, full query
 * and letter tokens) so "Fatema 103" reaches Fatema's payments too.
 */
export async function fetchPaymentCandidates(query: NormalizedQuery): Promise<SearchCandidate[]> {
  const supabase = await createClient();
  const paymentIds = new Set<string>();

  const { data: textMatches, error: textError } = await supabase
    .from("payments")
    .select("id")
    .or(
      [
        `receipt_number.ilike.${quotedOrPattern(query.trimmed)}`,
        `cheque_number.ilike.${quotedOrPattern(query.trimmed)}`,
        `transaction_reference.ilike.${quotedOrPattern(query.trimmed)}`,
      ].join(",")
    )
    .limit(ID_AXIS_LIMIT);
  if (textError) throwOnError(textError);
  for (const p of textMatches ?? []) paymentIds.add(p.id);

  const bmrIds = await bmrIdsByNumberOrCustomer(supabase, query);
  if (bmrIds.length > 0) {
    const { data, error } = await supabase
      .from("payments")
      .select("id")
      .in("bmr_id", bmrIds)
      .order("payment_date", { ascending: false })
      .limit(ID_AXIS_LIMIT);
    if (error) throwOnError(error);
    for (const p of data ?? []) paymentIds.add(p.id);
  }

  if (paymentIds.size === 0) return [];
  const { data, error } = await supabase
    .from("payments")
    .select(
      "id, receipt_number, cheque_number, transaction_reference, bmr_id, payment_date, created_at"
    )
    .in("id", [...paymentIds])
    .order("payment_date", { ascending: false })
    .order("id")
    .limit(CANDIDATE_LIMIT);
  if (error) throwOnError(error);
  const rows = data ?? [];
  if (rows.length === 0) return [];

  const identity = await bmrIdentityFor([...new Set(rows.map((r) => r.bmr_id))]);
  return rows.map((p): SearchCandidate => {
    const info = identity.get(p.bmr_id);
    const row: CandidateRow = {
      id: p.id,
      sortKey: p.receipt_number ?? p.transaction_reference ?? p.cheque_number ?? p.id,
      createdAt: p.created_at,
      values: {
        receipt_number: p.receipt_number,
        cheque_number: p.cheque_number,
        transaction_reference: p.transaction_reference,
        bmr_number: info?.bmr_number ?? null,
        customer_name: info?.customer_name ?? null,
      },
    };
    return {
      entity: "payments",
      row,
      title: p.receipt_number ?? p.transaction_reference ?? p.cheque_number ?? "Payment receipt",
      meta: joinMeta([
        info?.bmr_number != null ? `BMR ${info.bmr_number}` : null,
        info?.customer_name ?? null,
        p.payment_date,
      ]),
      href: `/financial/payments/${p.id}`,
    };
  });
}

// --- Installments ----------------------------------------------------------------

export async function fetchInstallmentCandidates(query: NormalizedQuery): Promise<SearchCandidate[]> {
  const supabase = await createClient();
  const bmrIds = await bmrIdsByNumberOrCustomer(supabase, query);
  if (bmrIds.length === 0) return [];

  const { data, error } = await supabase
    .from("installments")
    .select("id, installment_no, bmr_id, status, created_at")
    .in("bmr_id", bmrIds)
    .order("installment_no")
    .order("id")
    .limit(CANDIDATE_LIMIT);
  if (error) throwOnError(error);
  const rows = data ?? [];
  if (rows.length === 0) return [];

  const identity = await bmrIdentityFor([...new Set(rows.map((r) => r.bmr_id))]);
  return rows.map((i): SearchCandidate => {
    const info = identity.get(i.bmr_id);
    const row: CandidateRow = {
      id: i.id,
      sortKey: `${String(info?.bmr_number ?? 0).padStart(8, "0")}-${String(i.installment_no).padStart(5, "0")}`,
      createdAt: i.created_at,
      values: {
        installment_no: i.installment_no,
        bmr_number: info?.bmr_number ?? null,
        customer_name: info?.customer_name ?? null,
      },
    };
    return {
      entity: "installments",
      row,
      title: `Installment ${i.installment_no}${info ? ` · BMR ${info.bmr_number}` : ""}`,
      meta: joinMeta([info?.customer_name ?? null, i.status]),
      href: `/bmrs/${i.bmr_id}`,
    };
  });
}

// --- Development / registration charges --------------------------------------------

/**
 * Charges hang off BMR accounts, so their axes are the charge text columns
 * (label / charge_type+description — quoted or-tree literals) plus the shared
 * BMR identity axes (exact BMR number + customer name).
 */
async function fetchChargeCandidates(
  entity: "development_charges" | "registration_charges",
  query: NormalizedQuery
): Promise<SearchCandidate[]> {
  const supabase = await createClient();
  const isDev = entity === "development_charges";
  const ids = new Set<string>();

  if (isDev) {
    const { data, error } = await supabase
      .from("development_charges")
      .select("id")
      .ilike("label", matchPattern(query.trimmed))
      .limit(ID_AXIS_LIMIT);
    if (error) throwOnError(error);
    for (const r of data ?? []) ids.add(r.id);
  } else {
    const { data, error } = await supabase
      .from("registration_charges")
      .select("id")
      .or(
        [
          `charge_type.ilike.${quotedOrPattern(query.trimmed)}`,
          `description.ilike.${quotedOrPattern(query.trimmed)}`,
        ].join(",")
      )
      .limit(ID_AXIS_LIMIT);
    if (error) throwOnError(error);
    for (const r of data ?? []) ids.add(r.id);
  }

  const bmrIds = await bmrIdsByNumberOrCustomer(supabase, query);
  if (bmrIds.length > 0) {
    const idLists = await Promise.all([
      isDev
        ? supabase.from("development_charges").select("id").in("bmr_id", bmrIds).limit(ID_AXIS_LIMIT)
        : supabase.from("registration_charges").select("id").in("bmr_id", bmrIds).limit(ID_AXIS_LIMIT),
    ]);
    for (const { data, error } of idLists) {
      if (error) throwOnError(error);
      for (const r of data ?? []) ids.add(r.id);
    }
  }

  if (ids.size === 0) return [];

  // Identity-shape projection so the two tables' differing text columns
  // (development charges carry `label`; registration charges carry
  // `charge_type` + `description`) share one bounded, type-safe read path.
  interface ChargeLite {
    id: string;
    title: string | null;
    description: string | null;
    bmr_id: string;
    status: string;
    created_at: string;
  }
  let lites: ChargeLite[] = [];
  if (isDev) {
    const { data, error } = await supabase
      .from("development_charges")
      .select("id, label, bmr_id, status, created_at")
      .in("id", [...ids])
      .order("created_at", { ascending: false })
      .order("id")
      .limit(CANDIDATE_LIMIT);
    if (error) throwOnError(error);
    lites = (data ?? []).map((r) => ({
      id: r.id,
      title: r.label,
      description: null,
      bmr_id: r.bmr_id,
      status: r.status,
      created_at: r.created_at,
    }));
  } else {
    const { data, error } = await supabase
      .from("registration_charges")
      .select("id, charge_type, description, bmr_id, status, created_at")
      .in("id", [...ids])
      .order("created_at", { ascending: false })
      .order("id")
      .limit(CANDIDATE_LIMIT);
    if (error) throwOnError(error);
    lites = (data ?? []).map((r) => ({
      id: r.id,
      title: r.charge_type,
      description: r.description,
      bmr_id: r.bmr_id,
      status: r.status,
      created_at: r.created_at,
    }));
  }
  if (lites.length === 0) return [];

  const identity = await bmrIdentityFor([...new Set(lites.map((r) => r.bmr_id))]);
  return lites.map((r): SearchCandidate => {
    const info = identity.get(r.bmr_id);
    const row: CandidateRow = {
      id: r.id,
      sortKey: `${r.created_at}-${r.id}`,
      createdAt: r.created_at,
      values: {
        label: isDev ? r.title : null,
        charge_type: isDev ? null : r.title,
        description: r.description,
        bmr_number: info?.bmr_number ?? null,
        customer_name: info?.customer_name ?? null,
      },
    };
    return {
      entity,
      row,
      title: r.title || (isDev ? "Development charge" : "Registration charge"),
      meta: joinMeta([
        info?.bmr_number != null ? `BMR ${info.bmr_number}` : null,
        info?.customer_name ?? null,
        r.status,
      ]),
      href: `/bmrs/${r.bmr_id}`,
    };
  });
}

export function fetchDevChargeCandidates(query: NormalizedQuery): Promise<SearchCandidate[]> {
  return fetchChargeCandidates("development_charges", query);
}

export function fetchRegistrationChargeCandidates(query: NormalizedQuery): Promise<SearchCandidate[]> {
  return fetchChargeCandidates("registration_charges", query);
}

// --- Refunds --------------------------------------------------------------------

/**
 * Refund axes: the refund's own cheque number / transaction reference (quoted
 * or-tree), the source payment's receipt / transaction reference, and the BMR
 * identity axes (exact BMR number + customer name).
 */
export async function fetchRefundCandidates(query: NormalizedQuery): Promise<SearchCandidate[]> {
  const supabase = await createClient();
  const refundIds = new Set<string>();

  const { data: own, error: ownError } = await supabase
    .from("refunds")
    .select("id")
    .or(
      [
        `cheque_number.ilike.${quotedOrPattern(query.trimmed)}`,
        `transaction_reference.ilike.${quotedOrPattern(query.trimmed)}`,
      ].join(",")
    )
    .limit(ID_AXIS_LIMIT);
  if (ownError) throwOnError(ownError);
  for (const r of own ?? []) refundIds.add(r.id);

  const { data: viaPayments, error: payError } = await supabase
    .from("payments")
    .select("id")
    .or(
      [
        `receipt_number.ilike.${quotedOrPattern(query.trimmed)}`,
        `transaction_reference.ilike.${quotedOrPattern(query.trimmed)}`,
      ].join(",")
    )
    .limit(ID_AXIS_LIMIT);
  if (payError) throwOnError(payError);
  const paymentIds = (viaPayments ?? []).map((p) => p.id);
  if (paymentIds.length > 0) {
    const { data, error } = await supabase
      .from("refunds")
      .select("id")
      .in("payment_id", paymentIds)
      .limit(ID_AXIS_LIMIT);
    if (error) throwOnError(error);
    for (const r of data ?? []) refundIds.add(r.id);
  }

  const bmrIds = await bmrIdsByNumberOrCustomer(supabase, query);
  if (bmrIds.length > 0) {
    const { data, error } = await supabase
      .from("refunds")
      .select("id")
      .in("bmr_id", bmrIds)
      .limit(ID_AXIS_LIMIT);
    if (error) throwOnError(error);
    for (const r of data ?? []) refundIds.add(r.id);
  }

  if (refundIds.size === 0) return [];
  const { data, error } = await supabase
    .from("refunds")
    .select(
      "id, cheque_number, transaction_reference, bmr_id, payment_id, refund_date, status, created_at"
    )
    .in("id", [...refundIds])
    .order("refund_date", { ascending: false })
    .order("id")
    .limit(CANDIDATE_LIMIT);
  if (error) throwOnError(error);
  const rows = data ?? [];
  if (rows.length === 0) return [];

  const identity = await bmrIdentityFor([...new Set(rows.map((r) => r.bmr_id))]);
  return rows.map((r): SearchCandidate => {
    const info = identity.get(r.bmr_id);
    const row: CandidateRow = {
      id: r.id,
      sortKey: r.id,
      createdAt: r.created_at,
      values: {
        cheque_number: r.cheque_number,
        transaction_reference: r.transaction_reference,
        bmr_number: info?.bmr_number ?? null,
        customer_name: info?.customer_name ?? null,
      },
    };
    return {
      entity: "refunds",
      row,
      title: `Refund · BMR ${info?.bmr_number ?? "?"}`,
      meta: joinMeta([info?.customer_name ?? null, r.refund_date, r.status]),
      href: `/financial/refunds/${r.id}`,
    };
  });
}

// --- Settlements -----------------------------------------------------------------

/**
 * Settlements have no table of their own — reuse the audited read-only
 * settlement identity from settlement.repository.ts (settlement-completion
 * audit row paired with the payment written in the same transaction), which
 * already implements the section's confirmed search semantics.
 */
export async function fetchSettlementCandidates(query: NormalizedQuery): Promise<SearchCandidate[]> {
  const { rows } = await listActiveSettlements(query.trimmed, { page: 1, pageSize: CANDIDATE_LIMIT });
  if (rows.length === 0) return [];
  const customers = await getCustomersByIds(
    [...new Set(rows.map((r) => r.customerId))].filter((id): id is string => Boolean(id))
  );
  const customerName = new Map(customers.map((c) => [c.id, c.full_name]));
  return rows.map((s): SearchCandidate => {
    const name = s.customerId ? customerName.get(s.customerId) ?? null : null;
    const row: CandidateRow = {
      id: s.settlementPaymentId,
      sortKey: String(s.bmrNumber),
      values: { bmr_number: s.bmrNumber, customer_name: name },
    };
    return {
      entity: "settlements",
      row,
      title: `Settlement · BMR ${s.bmrNumber}`,
      meta: joinMeta([name]),
      href: `/financial/settlements/${s.settlementPaymentId}`,
    };
  });
}

// --- Land registrations ------------------------------------------------------------

/** Reuse the section's dedicated search (deed/purchaser/seller/BMR/customer/plot axes). */
export async function fetchLandRegistrationCandidates(
  query: NormalizedQuery
): Promise<SearchCandidate[]> {
  const { rows } = await searchLandRegistrations(query.trimmed, { pageSize: CANDIDATE_LIMIT });
  if (rows.length === 0) return [];
  const identity = await bmrIdentityFor([...new Set(rows.map((r) => r.bmr_id))]);
  return rows.map((r): SearchCandidate => {
    const info = identity.get(r.bmr_id);
    const row: CandidateRow = {
      id: r.id,
      sortKey: r.deed_number,
      createdAt: r.created_at,
      values: {
        deed_number: r.deed_number,
        purchaser_name: r.purchaser_name,
        seller_name: r.seller_name,
        bmr_number: info?.bmr_number ?? null,
        customer_name: info?.customer_name ?? null,
      },
    };
    return {
      entity: "land_registrations",
      row,
      title: r.deed_number,
      meta: joinMeta([
        r.purchaser_name,
        info?.bmr_number != null ? `BMR ${info.bmr_number}` : null,
        r.registration_date,
      ]),
      href: `/land-registration/${r.id}`,
    };
  });
}

// --- Audit logs --------------------------------------------------------------------

/**
 * Preserve the Audit Logs section's confirmed search semantics unchanged by
 * delegating to listAuditLogs (action / entity_type / summary with its own
 * correct or-tree escaping). RLS governs visibility.
 */
export async function fetchAuditLogCandidates(query: NormalizedQuery): Promise<SearchCandidate[]> {
  if (!query.trimmed) return [];
  const { rows } = await listAuditLogs({ pageSize: CANDIDATE_LIMIT, q: query.trimmed });
  return rows.map((r): SearchCandidate => {
    const title = r.summary ?? `${r.action} · ${r.entity_type}`;
    const row: CandidateRow = {
      id: r.id,
      sortKey: title,
      createdAt: r.created_at,
      values: { action: r.action, entity_type: r.entity_type, summary: r.summary },
    };
    return {
      entity: "audit_logs",
      row,
      title,
      meta: joinMeta([r.action, r.entity_type, r.created_at]),
      href: `/audit-logs?q=${encodeURIComponent(r.action)}`,
    };
  });
}

// --- Aggregator ---------------------------------------------------------------------

/**
 * Bounded candidate sets for every searchable entity. All fetchers run on the
 * same authenticated client context; database errors propagate untouched (the
 * caller must never mistake a failure for "no results").
 */
export async function fetchSearchCandidates(query: NormalizedQuery): Promise<SearchCandidate[]> {
  const groups = await Promise.all([
    fetchCustomerCandidates(query),
    fetchBmrCandidates(query),
    fetchPropertyCandidates(query),
    fetchPaymentCandidates(query),
    fetchInstallmentCandidates(query),
    fetchDevChargeCandidates(query),
    fetchRegistrationChargeCandidates(query),
    fetchRefundCandidates(query),
    fetchSettlementCandidates(query),
    fetchLandRegistrationCandidates(query),
    fetchAuditLogCandidates(query),
  ]);
  return groups.flat();
}








