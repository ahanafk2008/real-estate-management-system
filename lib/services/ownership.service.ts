import { requireAdmin } from "@/lib/server/auth";
import { transferOwnership, type TransferOwnershipParams } from "@/lib/repositories/ownership.repository";
import { requireDate, requireOptionalString, requireUuid } from "@/lib/server/validation";

export interface TransferOwnershipInput {
  bmrId: string;
  newOwnerCustomerId: string;
  transferDate: string;
  notes?: string | null;
}

export async function transfer(input: TransferOwnershipInput): Promise<string> {
  const session = await requireAdmin();
  const bmrId = requireUuid(input.bmrId, "BMR id");
  const newOwnerCustomerId = requireUuid(input.newOwnerCustomerId, "New owner customer id");
  const transferDate = requireDate(input.transferDate, "Transfer date");
  const notes = requireOptionalString(input.notes, 1000);

  const params: TransferOwnershipParams = {
    bmrId,
    newOwnerCustomerId,
    transferDate,
    actorId: session.user.id,
    notes,
  };
  return transferOwnership(params);
}