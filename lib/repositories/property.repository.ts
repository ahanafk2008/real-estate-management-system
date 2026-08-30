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
  price: number;
  notes: string | null;
}

export interface CreatePropertyParams {
  projectId: string;
  plotNumber: string;
  size: number | null;
  sizeUnit: string | null;
  price: number;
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
  let propertyIds: string[] | null = null;
  if (/^\d+$/.test(digits)) {
    const { data: accounts, error: accountErr } = await supabase
      .from("bmr_accounts")
      .select("id")
      .eq("bmr_number", Number(digits));
    if (accountErr) throwOnError(accountErr);
    if (accounts?.length) {
      const { data: propLinks, error: linkErr } = await supabase
        .from("bmr_properties")
        .select("property_id")
        .in("bmr_id", accounts.map((a) => a.id));
      if (linkErr) throwOnError(linkErr);
      propertyIds = propLinks?.map((l) => l.property_id) ?? [];
    }
  }
  if (propertyIds !== null && propertyIds.length === 0) {
    return { rows: [], total: 0, page, pageSize };
  }
  let queryBuilder = supabase.from("properties").select("*", { count: "exact" }).is("deleted_at", null);
  if (propertyIds) queryBuilder = queryBuilder.in("id", propertyIds);
  else queryBuilder = queryBuilder.ilike("plot_number", matchPattern(query));
  if (options.projectId) queryBuilder = queryBuilder.eq("project_id", options.projectId);
  if (options.status) queryBuilder = queryBuilder.eq("status", options.status);
  const { data, count, error } = await queryBuilder.order("plot_number").range(from, to);
  if (error) throwOnError(error);
  return { rows: data ?? [], total: count ?? 0, page, pageSize };
}
