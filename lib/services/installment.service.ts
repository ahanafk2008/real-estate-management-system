import { requireCompanyMember } from "@/lib/server/auth";
import { editInstallmentSchedule as repoEditInstallmentSchedule } from "@/lib/repositories/installment.repository";
import { requireAmount, requireOptionalString, requireUuid } from "@/lib/server/validation";

export interface EditInstallmentScheduleInput {
  bmrId: string;
  installmentAmount: string;
  reason: string;
}

export async function editInstallmentSchedule(input: EditInstallmentScheduleInput): Promise<void> {
  // Class A (normal operation): edit_installment_schedule runs
  // require_company_member (00070).
  const session = await requireCompanyMember();
  const bmrId = requireUuid(input.bmrId, "BMR id");
  const installmentAmount = Number(requireAmount(input.installmentAmount, "Installment amount"));
  const reason = requireOptionalString(input.reason, 500) ?? "";

  await repoEditInstallmentSchedule({
    actorId: session.user.id,
    bmrId,
    installmentAmount,
    reason,
  });
}