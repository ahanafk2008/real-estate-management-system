import { createClient } from "@/lib/supabase/server";
import type { Database } from "@/lib/supabase/types";
import {
  clampPageToTotal,
  matchPattern,
  normalizePage,
  pageRange,
  throwOnError,
  type PageOptions,
  type PageResult,
} from "./common";

export type LandRegistrationRow = Database["public"]["Tables"]["land_registrations"]["Row"];
export type LandRegistrationPlotRow =
  Database["public"]["Tables"]["land_registration_plots"]["Row"];

export async function getLandRegistration(id: string): Promise<LandRegistrationRow | null> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("land_registrations")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (error) throwOnError(error);
  return data;
}

export async function listLandRegistrationsByBmr(bmrId: string): Promise<LandRegistrationRow[]> {
  // Reverse lookup for the BMR detail page: all deeds recorded against one
  // BMR account (land_registrations.bmr_id -> bmr_accounts.id). Uses the same
  // authenticated server client as every other read, so the table's RLS
  // policies (staff select) remain authoritative — no service-role bypass.
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("land_registrations")
    .select("*")
    .eq("bmr_id", bmrId)
    .order("registration_date", { ascending: false })
    .order("created_at", { ascending: false });
  if (error) throwOnError(error);
  return data ?? [];
}

export async function getLandRegistrationPlots(
  registrationId: string
): Promise<LandRegistrationPlotRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("land_registration_plots")
    .select("*")
    .eq("land_registration_id", registrationId)
    .order("created_at");
  if (error) throwOnError(error);
  return data ?? [];
}

export interface ListLandRegistrationsOptions extends PageOptions {
  /** Search axis: restrict to registrations of these BMR accounts. */
  bmrIds?: string[];
  /** Search axis: restrict to these registration ids. */
  registrationIds?: string[];
}

export async function listLandRegistrations(
  options: ListLandRegistrationsOptions = {}
): Promise<PageResult<LandRegistrationRow>> {
  const { page, pageSize } = normalizePage(options);
  // Search axes arrive as pre-resolved id sets. An EMPTY set must short-circuit
  // to an empty page, and the ids themselves are server-generated UUIDs (never
  // user input), so the .or() logic tree below cannot be corrupted by a query.
  if (options.bmrIds && options.bmrIds.length === 0) return { rows: [], total: 0, page, pageSize };
  if (options.registrationIds && options.registrationIds.length === 0) {
    return { rows: [], total: 0, page, pageSize };
  }
  const supabase = await createClient();
  // Shared filter chain so the out-of-range pre-count and the final paginated
  // query always agree on the filtered total. Both branches select "*" so the
  // builder keeps one row type — PostgREST ignores the columns on a head:true
  // count query (it returns no body), so a single shape is all that is needed.
  const buildQuery = (head: boolean) => {
    let query = supabase
      .from("land_registrations")
      .select("*", { count: "exact", head });
    if (options.bmrIds && options.registrationIds) {
      query = query.or(
        [`bmr_id.in.(${options.bmrIds.join(",")})`, `id.in.(${options.registrationIds.join(",")})`].join(",")
      );
    } else if (options.bmrIds) {
      query = query.in("bmr_id", options.bmrIds);
    } else if (options.registrationIds) {
      query = query.in("id", options.registrationIds);
    }
    return query;
  };
  // An offset past the row count makes PostgREST reject the Range header with
  // PGRST103 / HTTP 416 ("Requested range not satisfiable"). Pages beyond the
  // first therefore resolve the filtered total via a cheap head-only count and
  // clamp down to the final page. Page 1 keeps its original single-query path.
  let effectivePage = page;
  if (page > 1) {
    const { count: filteredTotal, error: countError } = await buildQuery(true);
    if (countError) throwOnError(countError);
    effectivePage = clampPageToTotal(page, filteredTotal ?? 0, pageSize);
  }
  const { from, to } = pageRange(effectivePage, pageSize);
  const { data, count, error } = await buildQuery(false)
    .order("registration_date", { ascending: false })
    .order("created_at", { ascending: false })
    .range(from, to);
  if (error) throwOnError(error);
  return { rows: data ?? [], total: count ?? 0, page: effectivePage, pageSize };
}

/**
 * Dedicated Land Registration search (server-side). Resolves the user query
 * against the section's real search axes — deed number / purchaser / seller on
 * the registration row itself, exact BMR number, customer name, and plot
 * identifiers (dag / mouza / khatian) — then delegates pagination, ordering and
 * RLS to listLandRegistrations.
 *
 * Escaping: user input only ever appears inside a QUOTED PostgREST logic-tree
 * literal with BACKSLASH-escaped quotes (same idiom as the audited trash
 * search). The doubling idiom (`""`) used by Payments/Refunds breaks with
 * PGRST100 when the value also contains a comma, so it is deliberately not
 * used here.
 */
export async function searchLandRegistrations(
  query: string,
  options: ListLandRegistrationsOptions = {}
): Promise<PageResult<LandRegistrationRow>> {
  const { page, pageSize } = normalizePage(options);
  const trimmed = query.trim();
  if (!trimmed) return listLandRegistrations(options);
  // Quoted literal: commas/parens/quotes cannot corrupt the or=(...) tree.
  const orPattern = `"*${trimmed.replace(/"/g, '\\"')}*"`;
  const supabase = await createClient();

  // 1. Deed number, purchaser and seller on the registration row itself.
  const { data: textRows, error: textError } = await supabase
    .from("land_registrations")
    .select("id")
    .or(
      `deed_number.ilike.${orPattern},purchaser_name.ilike.${orPattern},seller_name.ilike.${orPattern}`
    );
  if (textError) throwOnError(textError);
  const registrationIds = new Set((textRows ?? []).map((r) => r.id));

  // 2. Exact BMR number (numeric identifiers match exactly, not partially).
  const bmrIds = new Set<string>();
  if (/^\d+$/.test(trimmed)) {
    const { data, error } = await supabase
      .from("bmr_accounts")
      .select("id")
      .eq("bmr_number", Number(trimmed));
    if (error) throwOnError(error);
    for (const b of data ?? []) bmrIds.add(b.id);
  }

  // 3. Customer name -> the BMR accounts owned by that customer.
  const { data: customers, error: custError } = await supabase
    .from("customers")
    .select("id")
    .ilike("full_name", matchPattern(trimmed));
  if (custError) throwOnError(custError);
  const customerIds = (customers ?? []).map((c) => c.id);
  if (customerIds.length > 0) {
    const { data: bmrs, error: bmrError } = await supabase
      .from("bmr_accounts")
      .select("id")
      .in("customer_id", customerIds);
    if (bmrError) throwOnError(bmrError);
    for (const b of bmrs ?? []) bmrIds.add(b.id);
  }

  // 4. Plot identifiers recorded per registration (dag / mouza / khatian).
  const { data: plots, error: plotError } = await supabase
    .from("land_registration_plots")
    .select("land_registration_id")
    .or(`dag_number.ilike.${orPattern},mouza.ilike.${orPattern},khatian.ilike.${orPattern}`);
  if (plotError) throwOnError(plotError);
  for (const p of plots ?? []) registrationIds.add(p.land_registration_id);

  if (registrationIds.size === 0 && bmrIds.size === 0) {
    return { rows: [], total: 0, page, pageSize };
  }

  return listLandRegistrations({
    ...options,
    ...(bmrIds.size > 0 ? { bmrIds: [...bmrIds] } : {}),
    ...(registrationIds.size > 0 ? { registrationIds: [...registrationIds] } : {}),
  });
}

export interface CreateLandRegistrationPlotParams {
  bmrPropertyId: string;
  mouza: string;
  khatian: string;
  dagNumber: string;
}

export interface CreateLandRegistrationParams {
  deedNumber: string;
  registrationDate: string;
  bmrId: string;
  purchaserName: string;
  sellerName: string;
  plotSize: number;
  plotSizeUnit: string;
  notes: string | null;
  registeredBy: string;
  plots: CreateLandRegistrationPlotParams[];
}

export async function createLandRegistration(params: CreateLandRegistrationParams): Promise<string> {
  const supabase = await createClient();
  // The SECURITY DEFINER RPC (00055) is the authoritative write path: it
  // re-checks eligibility (BMR exists, owned by the caller, ACTIVE/COMPLETED,
  // v_bmr_ledger.remaining = 0) and writes the registration, its per-plot land
  // identifiers and the audit entry in ONE transaction.
  const { data, error } = await supabase.rpc("create_land_registration", {
    p_deed_number: params.deedNumber,
    p_registration_date: params.registrationDate,
    p_bmr_id: params.bmrId,
    p_purchaser_name: params.purchaserName,
    p_seller_name: params.sellerName,
    p_plot_size: params.plotSize,
    p_plot_size_unit: params.plotSizeUnit,
    p_notes: params.notes,
    p_plots: params.plots.map((p) => ({
      bmr_property_id: p.bmrPropertyId,
      mouza: p.mouza,
      khatian: p.khatian,
      dag_number: p.dagNumber,
    })),
    p_actor_id: params.registeredBy,
  });
  if (error) throwOnError(error);
  return data as string;
}

export interface AttachDocumentParams {
  registrationId: string;
  storageKey: string;
  fileName: string;
  fileSize: number;
  mimeType: string;
}

export async function attachLandRegistrationDocument(params: AttachDocumentParams): Promise<void> {
  const supabase = await createClient();
  const { error } = await supabase
    .from("land_registrations")
    .update({
      document_storage_key: params.storageKey,
      document_file_name: params.fileName,
      document_file_size: params.fileSize,
      document_mime_type: params.mimeType,
    })
    .eq("id", params.registrationId);
  if (error) throwOnError(error);
}
