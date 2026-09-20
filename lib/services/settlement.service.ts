import { requireCompanyMember } from "@/lib/server/auth";
import {
  earlySettlement,
  type SettleParams,
} from "@/lib/repositories/settlement.repository";
import type { PaymentMethod } from "@/lib/supabase/types";
import {
  requireAmount,
  requireDate,
  requireOneOf,
  requireOptionalString,
  requireUuid,
} from "@/lib/server/validation";

export interface EarlySettlementInput {
  bmrId: string;
  amount: string;
  paymentDate: string;
  method: PaymentMethod;
  notes?: string | null;
}

const METHODS = ["CASH", "BANK"] as const;

export async function earlySettle(input: EarlySettlementInput): Promise<string> {
  // Class A (normal operation): early_settlement runs require_company_member
  // (00070), with the approver check company-scoped inside the RPC.
  const session = await requireCompanyMember();
  const bmrId = requireUuid(input.bmrId, "BMR id");
  const amount = requireAmount(input.amount, "Settlement amount");
  const paymentDate = requireDate(input.paymentDate, "Payment date");
  const method = requireOneOf(input.method, "Method", METHODS);
  const notes = requireOptionalString(input.notes, 1000);

  const params: SettleParams = {
    bmrId,
    amount: Number(amount),
    paymentDate,
    method,
    actorId: session.user.id,
    notes,
  };
  return earlySettlement(params);
}