import { requireAdmin } from "@/lib/server/auth";
import {
  cancelBmr,
  createBmr,
  linkPlotToBmr,
  type CancelBmrParams,
  type CreateBmrParams,
  type LinkPlotParams,
} from "@/lib/repositories/bmr.repository";
import { requireAmount, requireDate, requireString, requireUuid } from "@/lib/server/validation";

export interface CreateBmrInput {
  customerId: string;
  projectId: string;
  installmentAmount: string;
}

export async function create(input: CreateBmrInput): Promise<string> {
  const session = await requireAdmin();
  const customerId = requireUuid(input.customerId, "Customer id");
  const projectId = requireUuid(input.projectId, "Project id");
  const installmentAmount = requireAmount(input.installmentAmount, "Installment amount");

  const params: CreateBmrParams = {
    customerId,
    projectId,
    installmentAmount: Number(installmentAmount),
    actorId: session.user.id,
  };
  return createBmr(params);
}

export interface LinkPlotInput {
  bmrId: string;
  propertyId: string;
  bookingDate: string;
  bookingMoneyAmount: string;
}

export async function linkPlot(input: LinkPlotInput): Promise<string> {
  const session = await requireAdmin();
  const bmrId = requireUuid(input.bmrId, "BMR id");
  const propertyId = requireUuid(input.propertyId, "Property id");
  const bookingDate = requireDate(input.bookingDate, "Booking date");
  const bookingMoneyAmount = requireAmount(input.bookingMoneyAmount, "Booking money amount");

  const params: LinkPlotParams = {
    bmrId,
    propertyId,
    bookingDate,
    bookingMoneyAmount: Number(bookingMoneyAmount),
    actorId: session.user.id,
  };
  return linkPlotToBmr(params);
}

export interface CancelBmrInput {
  bmrId: string;
  reason: string;
}

export async function cancel(input: CancelBmrInput): Promise<void> {
  const session = await requireAdmin();
  const bmrId = requireUuid(input.bmrId, "BMR id");
  const reason = requireString(input.reason, "Cancellation reason", 1000);

  const params: CancelBmrParams = { bmrId, reason, actorId: session.user.id };
  await cancelBmr(params);
}
