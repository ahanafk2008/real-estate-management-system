import { requireAdmin } from "@/lib/server/auth";
import { editInstallmentSchedule as repoEditInstallmentSchedule } from "@/lib/repositories/installment.repository";
import { requireAmount, requireOptionalString, requireUuid } from "@/lib/server/validation";

export interface EditInstallmentScheduleInput {
  bmrId: string;
  installmentAmount: string;
  reason: string;
}

export async function editInstallmentSchedule(input: EditInstallmentScheduleInput): Promise<void> {
  const session = await requireAdmin();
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