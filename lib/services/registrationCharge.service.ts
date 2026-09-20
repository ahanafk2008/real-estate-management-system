import { requireAdmin, requireCompanyMember } from "@/lib/server/auth";
import { requireAmount, requireOneOf, requireOptionalString, requireUuid } from "@/lib/server/validation";
import { REGISTRATION_CHARGE_TYPES } from "@/lib/registrations/display";
import {
  createRegistrationCharge,
  editRegistrationCharge,
  voidRegistrationCharge,
} from "@/lib/repositories/registrationCharge.repository";

export interface CreateRegistrationChargeInput {
  bmrId: string;
  chargeType: string;
  description: string;
  amount: string;
  dueDate: string;
}

export async function create(input: CreateRegistrationChargeInput): Promise<string> {
  // Class A (normal operation): create_registration_charge runs
  // require_company_member (00070).
  const session = await requireCompanyMember();
  const bmrId = requireUuid(input.bmrId, "BMR id");
  const chargeType = requireOneOf(input.chargeType, "Charge type", REGISTRATION_CHARGE_TYPES);
  const description = requireOptionalString(input.description, 500);
  const amount = Number(requireAmount(input.amount, "Amount"));
  const dueDate = input.dueDate ? input.dueDate : null;

  return createRegistrationCharge({
    actorId: session.user.id,
    bmrId,
    chargeType,
    description,
    amount,
    dueDate,
  });
}

export interface EditRegistrationChargeInput {
  chargeId: string;
  chargeType: string;
  description: string;
  amount: string;
  dueDate: string;
  reason: string;
}

export async function update(input: EditRegistrationChargeInput): Promise<void> {
  // Class A (normal operation): edit_registration_charge runs
  // require_company_member (00070).
  const session = await requireCompanyMember();
  const chargeId = requireUuid(input.chargeId, "Charge id");
  const chargeType = requireOneOf(input.chargeType, "Charge type", REGISTRATION_CHARGE_TYPES);
  const description = requireOptionalString(input.description, 500);
  const amount = Number(requireAmount(input.amount, "New amount"));
  const dueDate = input.dueDate ? input.dueDate : null;
  const reason = requireOptionalString(input.reason, 500);

  await editRegistrationCharge({
    actorId: session.user.id,
    chargeId,
    chargeType,
    description,
    amount,
    dueDate,
    reason,
  });
}

export interface VoidRegistrationChargeInput {
  chargeId: string;
  reason: string;
}

/** Class B (destructive): voiding a charge stays ADMIN-only (void_registration_charge). */
export async function voidCharge(input: VoidRegistrationChargeInput): Promise<void> {
  const session = await requireAdmin();
  const chargeId = requireUuid(input.chargeId, "Charge id");
  const reason = requireOptionalString(input.reason, 500);

  await voidRegistrationCharge({ actorId: session.user.id, chargeId, reason });
}
