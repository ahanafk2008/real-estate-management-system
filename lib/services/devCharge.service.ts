import { requireAdmin } from "@/lib/server/auth";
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
  const session = await requireAdmin();
  const bmrId = requireUuid(input.bmrId, "BMR id");
  const label = requireOptionalString(input.label, 200);
  const amountDue = Number(requireAmount(input.amountDue, "Amount due"));

  const chargeId = await createDevCharge({ bmrId, label, amountDue });

  const supabase = await createClient();
  const { error } = await supabase.rpc("write_audit", {
    p_actor_id: session.user.id,
    p_action: "CREATE",
    p_entity_type: "development_charges",
    p_entity_id: chargeId,
    p_summary: `development charge of ${amountDue} added`,
    p_old_values: null,
    p_new_values: { bmr_id: bmrId, label, amount_due: amountDue },
  });
  if (error) throwOnError(error);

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
  await requireAdmin();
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