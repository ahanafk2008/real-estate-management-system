import { createClient } from "@/lib/supabase/server";
import type { Database, PropertyStatus } from "@/lib/supabase/types";
import { matchPattern, normalizePage, pageRange, throwOnError, type PageOptions, type PageResult } from "./common";

export type PropertyRow = Database["public"]["Tables"]["properties"]["Row"];
export type BmrPropertyRow = Database["public"]["Tables"]["bmr_properties"]["Row"];

export async function listBmrPropertiesByBmrs(bmrIds: string[]): Promise<BmrPropertyRow[]> {
  if (bmrIds.length === 0) return [];
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("bmr_properties")
    .select("*")
    .in("bmr_id", bmrIds);
  if (error) throwOnError(error);
  return data ?? [];
}


export interface ListPropertiesOptions extends PageOptions {
  projectId?: string;
  status?: PropertyStatus;
}

export async function listProperties(options: ListPropertiesOptions = {}): Promise<PageResult<PropertyRow>> {
  const { page, pageSize } = normalizePage(options);
  const { from, to } = pageRange(page, pageSize);
  const supabase = await createClient();
  let query = supabase.from("properties").select("*", { count: "exact" }).is("deleted_at", null);
  if (options.projectId) query = query.eq("project_id", options.projectId);
  if (options.status) query = query.eq("status", options.status);
  const { data, count, error } = await query.order("plot_number").range(from, to);
  if (error) throwOnError(error);
  return { rows: data ?? [], total: count ?? 0, page, pageSize };
}

export async function getProperty(id: string): Promise<PropertyRow | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("properties").select("*").eq("id", id).maybeSingle();
  if (error) throwOnError(error);
  return data;
}

export async function getPropertiesByIds(ids: string[]): Promise<PropertyRow[]> {
  if (ids.length === 0) return [];
  const supabase = await createClient();
  const { data, error } = await supabase.from("properties").select("*").in("id", ids);
  if (error) throwOnError(error);
  return data ?? [];
}

export interface UpdatePropertyParams {
  size: number | null;
  sizeUnit: string | null;
  price: number | null;
  notes: string | null;
}

export interface CreatePropertyParams {
  projectId: string;
  plotNumber: string;
  size: number | null;
  sizeUnit: string | null;
  price: number | null;
  status: PropertyStatus;
  notes: string | null;
}

export async function createProperty(params: CreatePropertyParams): Promise<string> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("properties")
    .insert({
      project_id: params.projectId,
      plot_number: params.plotNumber,
      size: params.size,
      size_unit: params.sizeUnit,
      price: params.price,
      status: params.status,
      notes: params.notes,
    })
    .select("id")
    .single();
  if (error) throwOnError(error);
  return data.id;
}

export async function updateProperty(id: string, params: UpdatePropertyParams): Promise<void> {
  const supabase = await createClient();
  const { error } = await supabase
    .from("properties")
    .update({
      size: params.size ?? null,
      size_unit: params.sizeUnit ?? null,
      price: params.price,
      notes: params.notes ?? null,
    })
    .eq("id", id);
  if (error) throwOnError(error);
}

export async function propertyHasBmrLinks(id: string): Promise<boolean> {
  const supabase = await createClient();
  const { count, error } = await supabase
    .from("bmr_properties")
    .select("id", { count: "exact", head: true })
    .eq("property_id", id);
  if (error) throwOnError(error);
  return (count ?? 0) > 0;
}

export interface SearchPropertiesOptions extends PageOptions {
  projectId?: string;
  status?: PropertyStatus;
}

export async function searchProperties(query: string, options: SearchPropertiesOptions = {}): Promise<PageResult<PropertyRow>> {
  const { page, pageSize } = normalizePage(options);
  const { from, to } = pageRange(page, pageSize);
  const supabase = await createClient();
  const digits = query.trim().replace(/^bmr[#\s]*/i, "");
  if (/^\d+$/.test(digits)) {
    const { data: accounts, error: accountErr } = await supabase
      .from("bmr_accounts")
      .select("id")
      .eq("bmr_number", digits);
    if (accountErr) throwOnError(accountErr);
    if (accounts?.length) {
      const { data: propLinks, error: linkErr } = await supabase
        .from("bmr_properties")
        .select("property_id")
        .in("bmr_id", accounts.map((a) => a.id));
      if (linkErr) throwOnError(linkErr);
      const propertyIds = [...new Set(propLinks?.map((l) => l.property_id) ?? [])];
      if (propertyIds.length === 0) {
        return { rows: [], total: 0, page, pageSize };
      }
      let builder = supabase
        .from("properties")
        .select("*", { count: "exact" })
        .is("deleted_at", null)
        .in("id", propertyIds);
      if (options.projectId) builder = builder.eq("project_id", options.projectId);
      if (options.status) builder = builder.eq("status", options.status);
      const { data, count, error } = await builder.order("plot_number").range(from, to);
      if (error) throwOnError(error);
      return { rows: data ?? [], total: count ?? 0, page, pageSize };
    }
    // No BMR matches the number: fall through to the plot-number search below.
  }

  // Non-numeric queries may name the owner: resolve every plot linked through
  // any BMR of the matching customers, mirroring `searchLedger`'s customer
  // branch (live customers only, same as the customers list semantics). A
  // customer owning several BMRs/plots yields every one of their property rows.
  if (!/^\d+$/.test(digits) && query.trim().length > 0) {
    const { data: matchingCustomers, error: custError } = await supabase
      .from("customers")
      .select("id")
      .ilike("full_name", matchPattern(query))
      .is("deleted_at", null);
    if (custError) throwOnError(custError);
    const customerIds = matchingCustomers?.map((r) => r.id) ?? [];
    if (customerIds.length > 0) {
      const { data: bmrAccounts, error: bmrError } = await supabase
        .from("bmr_accounts")
        .select("id")
        .in("customer_id", customerIds);
      if (bmrError) throwOnError(bmrError);
      const bmrIds = bmrAccounts?.map((r) => r.id) ?? [];
      if (bmrIds.length > 0) {
        const { data: links, error: linkErr } = await supabase
          .from("bmr_properties")
          .select("property_id")
          .in("bmr_id", bmrIds);
        if (linkErr) throwOnError(linkErr);
        const propertyIds = [...new Set(links?.map((l) => l.property_id) ?? [])];
        if (propertyIds.length > 0) {
          let builder = supabase
            .from("properties")
            .select("*", { count: "exact" })
            .is("deleted_at", null)
            .in("id", propertyIds);
          if (options.projectId) builder = builder.eq("project_id", options.projectId);
          if (options.status) builder = builder.eq("status", options.status);
          const { data, count, error } = await builder.order("plot_number").range(from, to);
          if (error) throwOnError(error);
          return { rows: data ?? [], total: count ?? 0, page, pageSize };
        }
      }
    }
    // No matching customer owns plots: fall through to the plot-number search.
  }

  let queryBuilder = supabase
    .from("properties")
    .select("*", { count: "exact" })
    .is("deleted_at", null)
    .ilike("plot_number", matchPattern(query));
  if (options.projectId) queryBuilder = queryBuilder.eq("project_id", options.projectId);
  if (options.status) queryBuilder = queryBuilder.eq("status", options.status);
  const { data, count, error } = await queryBuilder.order("plot_number").range(from, to);
  if (error) throwOnError(error);
  return { rows: data ?? [], total: count ?? 0, page, pageSize };
}
export interface BmrLinkableProperty {
  id: string;
  plot_number: string;
  size: number | null;
  size_unit: string | null;
  price: number | null;
  status: PropertyRow["status"];
  project_name: string | null;
  already_linked: boolean;
  linkable: boolean;
}

/**
 * Candidates for the BMR → "Link Property" searcher. Only plots in the BMR's
 * own project can be linked (enforced authoritatively by `link_plot_to_bmr`'s
 * same-project check), so the search is scoped to that project. It returns
 * AVAILABLE plots (linkable) plus any plots already linked to this BMR (so the
 * UI can render them as "Already linked" and keep them unselectable). The
 * existing DB constraints (`unique(bmr_id, property_id)` and the partial
 * `uq_active_bp_property`) remain the authoritative backstop against
 * duplicates and conflicting active links.
 */
export async function searchBmrLinkableProperties(bmrId: string, query: string): Promise<BmrLinkableProperty[]> {
  const supabase = await createClient();

  const { data: bmr, error: bmrError } = await supabase
    .from("bmr_accounts")
    .select("id, project_id")
    .eq("id", bmrId)
    .maybeSingle();
  if (bmrError) throwOnError(bmrError);
  if (!bmr) return [];

  const trimmed = query.trim().slice(0, 100);

  const [{ data: links, error: linksError }, { data: project, error: projectError }] = await Promise.all([
    supabase.from("bmr_properties").select("property_id").eq("bmr_id", bmrId),
    supabase.from("projects").select("name").eq("id", bmr.project_id).maybeSingle(),
  ]);
  if (linksError) throwOnError(linksError);
  if (projectError) throwOnError(projectError);

  const alreadyLinkedIds = new Set((links ?? []).map((l) => l.property_id));

  // AVAILABLE plots are linkable; plots already linked to this BMR are kept so
  // the UI can show them as disabled ("Already linked") instead of letting the
  // user guess where they went.
  const orParts = ["status.eq.AVAILABLE"];
  if (alreadyLinkedIds.size > 0) {
    orParts.push(`id.in.(${[...alreadyLinkedIds].join(",")})`);
  }

  let builder = supabase
    .from("properties")
    .select("*")
    .eq("project_id", bmr.project_id)
    .is("deleted_at", null)
    .or(orParts.join(","));

  // Search by plot number, or by the project name (typing "Alpha" lists all
  // plots of "Fake Alpha Residential" without requiring the full plot number).
  const matchesProjectName =
    trimmed.length > 0 && (project?.name ?? "").toLowerCase().includes(trimmed.toLowerCase());
  if (trimmed.length > 0 && !matchesProjectName) {
    builder = builder.ilike("plot_number", matchPattern(trimmed));
  }

  const { data, error } = await builder.order("plot_number").limit(50);
  if (error) throwOnError(error);

  return (data ?? []).map((r) => {
    const already_linked = alreadyLinkedIds.has(r.id);
    return {
      id: r.id,
      plot_number: r.plot_number,
      size: r.size,
      size_unit: r.size_unit,
      price: r.price == null ? null : Number(r.price),
      status: r.status,
      project_name: project?.name ?? null,
      already_linked,
      linkable: r.status === "AVAILABLE" && !already_linked,
    };
  });
}
