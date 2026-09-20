import { requireCompanyMember } from "@/lib/server/auth";
import { createDevCharge } from "@/lib/repositories/devCharge.repository";
import { requireAmount, requireOptionalString, requireUuid } from "@/lib/server/validation";
import { createClient } from "@/lib/supabase/server";
import { throwOnError } from "@/lib/repositories/common";

export interface CreateDevChargeInput {
  bmrId: string;
  label: string;
  amountDue: string;
}

export async function create(input: CreateDevChargeInput): Promise<string> {
  // Class A (normal operation): create_development_charge runs
  // require_company_member (00070).
  const session = await requireCompanyMember();
  const bmrId = requireUuid(input.bmrId, "BMR id");
  const label = requireOptionalString(input.label, 200);
  const amountDue = Number(requireAmount(input.amountDue, "Amount due"));

  // The create_development_charge RPC owns authorization (require_admin +
  // owns_bmr + ACTIVE status), the INSERT and the audit row atomically in ONE
  // transaction (00058), so no separate audit call is needed here.
  const chargeId = await createDevCharge({ bmrId, label, amountDue, actorId: session.user.id });

  return chargeId;
}

export interface EditDevChargeInput {
  chargeId: string;
  label: string;
  amountDue: string;
  reason: string;
}

/**
 * Controlled edit of a development charge definition via the
 * `edit_development_charge` RPC (00037). The RPC is server-authoritative:
 * it rejects amounts below the already-paid amount, preserves paid_amount,
 * never touches posted payments/allocations, and writes the audit entry.
 */
export async function editDevCharge(input: EditDevChargeInput): Promise<void> {
  // Class A (normal operation): edit_development_charge runs
  // require_company_member (00070).
  await requireCompanyMember();
  const chargeId = requireUuid(input.chargeId, "Charge id");
  const label = requireOptionalString(input.label, 200) ?? "";
  const amountDue = Number(requireAmount(input.amountDue, "Amount due"));
  const reason = requireOptionalString(input.reason, 500);

  const supabase = await createClient();
  const { error } = await supabase.rpc("edit_development_charge", {
    p_charge_id: chargeId,
    p_label: label,
    p_amount_due: amountDue,
    p_reason: reason ?? undefined,
  });
  if (error) throwOnError(error);
}