import { createClient } from "@/lib/supabase/server";
import type { Database } from "@/lib/supabase/types";
import { throwOnError } from "./common";
export type OwnershipHistoryRow = Database["public"]["Tables"]["ownership_history"]["Row"];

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