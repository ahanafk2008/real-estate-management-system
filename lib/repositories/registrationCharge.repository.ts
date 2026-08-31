import { createClient } from "@/lib/supabase/server";
import type { Database } from "@/lib/supabase/types";
import { matchPattern, normalizePage, pageRange, throwOnError, type PageOptions, type PageResult } from "./common";

export type RegistrationChargeRow = Database["public"]["Tables"]["registration_charges"]["Row"];

export async function listRegistrationCharges(bmrId: string): Promise<RegistrationChargeRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("registration_charges")
    .select("*")
    .eq("bmr_id", bmrId)
    .order("created_at");
  if (error) throwOnError(error);
  return data ?? [];
}

export interface ListRegistrationChargesOptions extends PageOptions {
  status?: RegistrationChargeRow["status"];
  chargeType?: string;
  bmrId?: string;
  bmrIds?: string[];
}

export async function listRegistrationChargesPaged(
  options: ListRegistrationChargesOptions = {}
): Promise<PageResult<RegistrationChargeRow>> {
  const { page, pageSize } = normalizePage(options);
  const { from, to } = pageRange(page, pageSize);
  if (options.bmrIds && options.bmrIds.length === 0) {
    return { rows: [], total: 0, page, pageSize };
  }
  const supabase = await createClient();
  let query = supabase.from("registration_charges").select("*", { count: "exact" });
  if (options.status) query = query.eq("status", options.status);
  if (options.chargeType) query = query.eq("charge_type", options.chargeType);
  if (options.bmrId) query = query.eq("bmr_id", options.bmrId);
  if (options.bmrIds) query = query.in("bmr_id", options.bmrIds);
  const { data, count, error } = await query.order("created_at", { ascending: false }).order("id").range(from, to);
  if (error) throwOnError(error);
  return { rows: data ?? [], total: count ?? 0, page, pageSize };
}

/**
 * Search registration charges by BMR number (numeric query) or by customer
 * name (text query), then delegate the pagination/filtering to
 * listRegistrationChargesPaged. Same shape as searchDevCharges.
 */
export async function searchRegistrationCharges(
  query: string,
  options: ListRegistrationChargesOptions = {}
): Promise<PageResult<RegistrationChargeRow>> {
  const { page, pageSize } = normalizePage(options);
  const supabase = await createClient();
  const trimmed = query.trim();

  let bmrIds: string[];
  if (/^\d+$/.test(trimmed)) {
    const { data, error } = await supabase.from("bmr_accounts").select("id").eq("bmr_number", Number(trimmed));
    if (error) throwOnError(error);
    bmrIds = data?.map((r) => r.id) ?? [];
    if (bmrIds.length === 0) return { rows: [], total: 0, page, pageSize };
  } else {
    const pattern = matchPattern(trimmed);
    const { data: customers, error: custError } = await supabase
      .from("customers")
      .select("id")
      .ilike("full_name", pattern);
    if (custError) throwOnError(custError);
    const customerIds = customers?.map((r) => r.id) ?? [];
    if (customerIds.length === 0) return { rows: [], total: 0, page, pageSize };
    const { data: bmrs, error: bmrError } = await supabase
      .from("bmr_accounts")
      .select("id")
      .in("customer_id", customerIds);
    if (bmrError) throwOnError(bmrError);
    bmrIds = bmrs?.map((r) => r.id) ?? [];
    if (bmrIds.length === 0) return { rows: [], total: 0, page, pageSize };
  }

  return listRegistrationChargesPaged({ ...options, bmrIds });
}

export async function getRegistrationCharge(id: string): Promise<RegistrationChargeRow | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("registration_charges").select("*").eq("id", id).maybeSingle();
  if (error) throwOnError(error);
  return data;
}

export async function getRegistrationChargesByIds(ids: string[]): Promise<RegistrationChargeRow[]> {
  if (ids.length === 0) return [];
  const supabase = await createClient();
  const { data, error } = await supabase.from("registration_charges").select("*").in("id", ids);
  if (error) throwOnError(error);
  return data ?? [];
}

export interface CreateRegistrationChargeParams {
  actorId: string;
  bmrId: string;
  chargeType: string;
  description: string | null;
  amount: number;
  dueDate: string | null;
}

export async function createRegistrationCharge(params: CreateRegistrationChargeParams): Promise<string> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("create_registration_charge", {
    p_bmr_id: params.bmrId,
    p_charge_type: params.chargeType,
    p_description: params.description ?? "",
    p_amount: params.amount,
    p_due_date: params.dueDate ?? undefined,
    p_actor_id: params.actorId,
  });
  if (error) throwOnError(error);
  return data as string;
}

export interface EditRegistrationChargeParams {
  actorId: string;
  chargeId: string;
  chargeType: string;
  description: string | null;
  amount: number;
  dueDate: string | null;
  reason: string | null;
}

export async function editRegistrationCharge(params: EditRegistrationChargeParams): Promise<void> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("edit_registration_charge", {
    p_charge_id: params.chargeId,
    p_charge_type: params.chargeType,
    p_description: params.description ?? "",
    p_amount: params.amount,
    p_due_date: params.dueDate ?? undefined,
    p_reason: params.reason ?? undefined,
    p_actor_id: params.actorId,
  });
  if (error) throwOnError(error);
}

export interface VoidRegistrationChargeParams {
  actorId: string;
  chargeId: string;
  reason: string | null;
}

export async function voidRegistrationCharge(params: VoidRegistrationChargeParams): Promise<void> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("void_registration_charge", {
    p_charge_id: params.chargeId,
    p_reason: params.reason ?? undefined,
    p_actor_id: params.actorId,
  });
  if (error) throwOnError(error);
}

