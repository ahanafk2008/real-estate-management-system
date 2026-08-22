import { createClient } from "@/lib/supabase/server";
import type { PaymentMethod } from "@/lib/supabase/types";
import { throwOnError } from "./common";

export interface SettleParams {
  bmrId: string;
  amount: number;
  paymentDate: string;
  method: PaymentMethod;
  actorId: string;
  notes?: string | null;
}

export async function earlySettlement(params: SettleParams): Promise<string> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("early_settlement", {
    p_bmr_id: params.bmrId,
    p_amount: params.amount,
    p_payment_date: params.paymentDate,
    p_method: params.method,
    p_actor_id: params.actorId,
    p_notes: params.notes ?? undefined,
  });
  if (error) throwOnError(error);
  return data as string;
}