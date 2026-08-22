import { createClient } from "@/lib/supabase/server";
import type { Database } from "@/lib/supabase/types";
import { normalizePage, pageRange, throwOnError, type PageOptions, type PageResult } from "./common";

export type OwnershipHistoryRow = Database["public"]["Tables"]["ownership_history"]["Row"];

export interface ListOwnershipTransfersOptions extends PageOptions {
  bmrId?: string;
}

export async function listOwnershipTransfers(
  options: ListOwnershipTransfersOptions = {}
): Promise<PageResult<OwnershipHistoryRow>> {
  const { page, pageSize } = normalizePage(options);
  const { from, to } = pageRange(page, pageSize);
  const supabase = await createClient();
  let query = supabase.from("ownership_history").select("*", { count: "exact" });
  if (options.bmrId) query = query.eq("bmr_id", options.bmrId);
  const { data, count, error } = await query.order("valid_from", { ascending: false }).range(from, to);
  if (error) throwOnError(error);
  return { rows: data ?? [], total: count ?? 0, page, pageSize };
}

export interface TransferOwnershipParams {
  bmrId: string;
  newOwnerCustomerId: string;
  transferDate: string;
  actorId: string;
  notes?: string | null;
}

export async function transferOwnership(params: TransferOwnershipParams): Promise<string> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("transfer_ownership", {
    p_bmr_id: params.bmrId,
    p_new_owner_customer_id: params.newOwnerCustomerId,
    p_transfer_date: params.transferDate,
    p_actor_id: params.actorId,
    p_notes: params.notes ?? undefined,
  });
  if (error) throwOnError(error);
  return data as string;
}

export async function getOwnershipHistory(bmrId: string): Promise<OwnershipHistoryRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("ownership_history")
    .select("*")
    .eq("bmr_id", bmrId)
    .order("valid_from", { ascending: false });
  if (error) throwOnError(error);
  return data ?? [];
}