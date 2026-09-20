import { createClient } from "@/lib/supabase/server";
import type { Database } from "@/lib/supabase/types";
import { matchPattern, normalizePage, pageRange, throwOnError, type PageOptions, type PageResult } from "./common";

export type InstallmentRow = Database["public"]["Tables"]["installments"]["Row"];

export type InstallmentPaymentState = "PAID" | "UNPAID" | "CANCELLED";

export type InstallmentListRow = Database["public"]["Views"]["v_installments_with_payment_state"]["Row"];

export async function editInstallmentSchedule(params: {
  actorId: string;
  bmrId: string;
  installmentAmount: number;
  reason: string;
}): Promise<void> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("edit_installment_schedule", {
    p_bmr_id: params.bmrId,
    p_installment_amount: params.installmentAmount,
    p_reason: params.reason || undefined,
    p_actor_id: params.actorId,
  });
  if (error) throwOnError(error);
}

export async function getInstallmentSchedule(bmrId: string): Promise<InstallmentRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("installments")
    .select("*")
    .eq("bmr_id", bmrId)
    .neq("status", "CANCELLED")
    .order("installment_no");
  if (error) throwOnError(error);
  return data ?? [];
}

export async function getInstallment(id: string): Promise<InstallmentRow | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("installments").select("*").eq("id", id).maybeSingle();
  if (error) throwOnError(error);
  return data;
}

export async function getInstallmentsByIds(ids: string[]): Promise<InstallmentRow[]> {
  if (ids.length === 0) return [];
  const supabase = await createClient();
  const { data, error } = await supabase.from("installments").select("*").in("id", ids);
  if (error) throwOnError(error);
  return data ?? [];
}

export interface ListInstallmentsOptions extends PageOptions {
  status?: InstallmentRow["status"];
  paymentState?: "PAID" | "UNPAID";
  bmrId?: string;
  bmrIds?: string[];
}

const SORT_COLUMN_MAP: Record<string, string> = {
  installment_no: "installment_no",
  bmr_number: "bmr_number",
  customer_name: "customer_name",
  amount: "amount",
  paid_amount: "paid_amount",
  outstanding: "outstanding",
  status: "status",
  payment_state: "payment_state",
};

export async function listInstallments(options: ListInstallmentsOptions = {}): Promise<PageResult<InstallmentListRow>> {
  const { page, pageSize, sort, sortDir } = normalizePage(options);
  const { from, to } = pageRange(page, pageSize);
  if (options.bmrIds && options.bmrIds.length === 0) {
    return { rows: [], total: 0, page, pageSize };
  }
  const supabase = await createClient();
  let query = supabase.from("v_installments_with_payment_state").select("*", { count: "exact" });
  if (options.status) query = query.eq("status", options.status);
  if (options.paymentState) query = query.eq("payment_state", options.paymentState);
  if (options.bmrId) query = query.eq("bmr_id", options.bmrId);
  if (options.bmrIds) query = query.in("bmr_id", options.bmrIds);

  const sortColumn = sort && SORT_COLUMN_MAP[sort] ? SORT_COLUMN_MAP[sort] : null;
  const dir = sortDir === "desc" ? "desc" : "asc";

  if (sortColumn) {
    query = query.order(sortColumn, { ascending: dir === "asc" });
    query = query.order("id", { ascending: true });
  } else {
    query = query
      .order("payment_priority", { ascending: true })
      .order("outstanding", { ascending: false, nullsFirst: true })
      .order("bmr_number", { ascending: true })
      .order("installment_no", { ascending: true })
      .order("id", { ascending: true });
  }

  const { data, count, error } = await query.range(from, to);
  if (error) throwOnError(error);
  return { rows: data ?? [], total: count ?? 0, page, pageSize };
}

export async function searchInstallments(
  query: string,
  options: ListInstallmentsOptions = {}
): Promise<PageResult<InstallmentListRow>> {
  const supabase = await createClient();
  const trimmed = query.trim();

  let bmrIds: string[];
  if (/^\d+$/.test(trimmed)) {
    const { data, error } = await supabase.from("bmr_accounts").select("id").eq("bmr_number", Number(trimmed));
    if (error) throwOnError(error);
    bmrIds = data?.map((r) => r.id) ?? [];
  } else {
    const pattern = matchPattern(trimmed);
    const { data: customers, error: custError } = await supabase
      .from("customers")
      .select("id")
      .ilike("full_name", pattern);
    if (custError) throwOnError(custError);
    const customerIds = customers?.map((r) => r.id) ?? [];
    if (customerIds.length === 0) {
      return { rows: [], total: 0, page: options.page ?? 1, pageSize: options.pageSize ?? 50 };
    }
    const { data: bmrs, error: bmrError } = await supabase
      .from("bmr_accounts")
      .select("id")
      .in("customer_id", customerIds);
    if (bmrError) throwOnError(bmrError);
    bmrIds = bmrs?.map((r) => r.id) ?? [];
  }

  return listInstallments({ ...options, bmrIds });
}