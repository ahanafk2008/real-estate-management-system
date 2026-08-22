import { createClient } from "@/lib/supabase/server";
import type { Database } from "@/lib/supabase/types";
import { matchPattern, normalizePage, pageRange, throwOnError, type PageOptions, type PageResult } from "./common";

export type CustomerRow = Database["public"]["Tables"]["customers"]["Row"];


export async function listCustomers(options: PageOptions = {}): Promise<PageResult<CustomerRow>> {
  const { page, pageSize } = normalizePage(options);
  const { from, to } = pageRange(page, pageSize);
  const supabase = await createClient();
  const { data, count, error } = await supabase
    .from("customers")
    .select("*", { count: "exact" })
    .is("deleted_at", null)
    .order("full_name")
    .order("id")
    .range(from, to);
  if (error) throwOnError(error);
  return { rows: data ?? [], total: count ?? 0, page, pageSize };
}

export async function getCustomer(id: string): Promise<CustomerRow | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("customers").select("*").eq("id", id).maybeSingle();
  if (error) throwOnError(error);
  return data;
}

export async function getCustomersByIds(ids: string[]): Promise<CustomerRow[]> {
  if (ids.length === 0) return [];
  const supabase = await createClient();
  const { data, error } = await supabase.from("customers").select("*").in("id", ids);
  if (error) throwOnError(error);
  return data ?? [];
}

export interface CreateCustomerParams {
  fullName: string;
  fatherName?: string | null;
  motherName?: string | null;
  dateOfBirth?: string | null;
  phone: string;
  alternatePhone?: string | null;
  email?: string | null;
  nid?: string | null;
  address?: string | null;
  profession?: string | null;
}

export async function createCustomer(params: CreateCustomerParams): Promise<string> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("customers")
    .insert({
      full_name: params.fullName,
      father_name: params.fatherName ?? null,
      mother_name: params.motherName ?? null,
      date_of_birth: params.dateOfBirth ?? null,
      phone: params.phone,
      alternate_phone: params.alternatePhone ?? null,
      email: params.email ?? null,
      nid: params.nid ?? null,
      address: params.address ?? null,
      profession: params.profession ?? null,
    })
    .select("id")
    .single();
  if (error) throwOnError(error);
  return data.id;
}

export async function updateCustomer(id: string, params: CreateCustomerParams): Promise<void> {
  const supabase = await createClient();
  const { error } = await supabase
    .from("customers")
    .update({
      full_name: params.fullName,
      father_name: params.fatherName ?? null,
      mother_name: params.motherName ?? null,
      date_of_birth: params.dateOfBirth ?? null,
      phone: params.phone,
      alternate_phone: params.alternatePhone ?? null,
      email: params.email ?? null,
      nid: params.nid ?? null,
      address: params.address ?? null,
      profession: params.profession ?? null,
    })
    .eq("id", id);
  if (error) throwOnError(error);
}

export async function customerHasActiveDependencies(id: string): Promise<boolean> {
  const supabase = await createClient();
  const { count, error } = await supabase
    .from("bmr_accounts")
    .select("id", { count: "exact", head: true })
    .eq("customer_id", id)
    .eq("status", "ACTIVE");
  if (error) throwOnError(error);
  return (count ?? 0) > 0;
}

export async function archiveCustomer(id: string, actorId: string): Promise<CustomerRow> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("customers")
    .update({ status: "ARCHIVED", deleted_at: new Date().toISOString(), deleted_by: actorId })
    .eq("id", id)
    .is("deleted_at", null)
    .select("*")
    .single();
  if (error) throwOnError(error);
  return data;
}

export async function searchCustomers(query: string, options: PageOptions = {}): Promise<PageResult<CustomerRow>> {
  const { page, pageSize } = normalizePage(options);
  const { from, to } = pageRange(page, pageSize);
  const pattern = matchPattern(query);
  const supabase = await createClient();
  const { data, count, error } = await supabase
    .from("customers")
    .select("*", { count: "exact" })
    .is("deleted_at", null)
    .or(`full_name.ilike.${pattern},phone.ilike.${pattern},nid.ilike.${pattern}`)
    .order("full_name")
    .order("id")
    .range(from, to);
  if (error) throwOnError(error);
  return { rows: data ?? [], total: count ?? 0, page, pageSize };
}
