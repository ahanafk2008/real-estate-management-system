import { requireAdmin, requireCompanyMember, requireStaff } from "@/lib/server/auth";
import {
  cancelBmr,
  createBmr,
  getBmr,
  linkPlotToBmr,
  type CancelBmrParams,
  type CreateBmrParams,
  type LinkPlotParams,
} from "@/lib/repositories/bmr.repository";
import {
  searchBmrLinkableProperties,
  type BmrLinkableProperty,
} from "@/lib/repositories/property.repository";
import { requireAmount, requireDate, requireOptionalString, requireString, requireUuid } from "@/lib/server/validation";
import { createClient } from "@/lib/supabase/server";
import { throwOnError } from "@/lib/repositories/common";
import { notifyBmrStatusChanged } from "@/lib/services/notification-producers";

export interface CreateBmrInput {
  customerId: string;
  projectId: string;
  installmentAmount: string;
  /** Printed BMR number from a legacy document; blank = allocate next. */
  bmrNumber?: string;
}

export async function create(input: CreateBmrInput): Promise<string> {
  // Class A (normal operation): create_bmr runs require_company_member (00070).
  const session = await requireCompanyMember();
  const customerId = requireUuid(input.customerId, "Customer id");
  const projectId = requireUuid(input.projectId, "Project id");
  const installmentAmount = requireAmount(input.installmentAmount, "Installment amount");
  const bmrNumber =
    typeof input.bmrNumber === "string" && input.bmrNumber.trim() !== ""
      ? requireString(input.bmrNumber, "BMR number", 50)
      : null;

  const params: CreateBmrParams = {
    customerId,
    projectId,
    installmentAmount: Number(installmentAmount),
    bmrNumber,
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
  // Class A (normal operation): link_plot_to_bmr runs require_company_member (00070).
  const session = await requireCompanyMember();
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

/** Class B (destructive): cancelling a BMR stays ADMIN-only (cancel_bmr). */
export async function cancel(input: CancelBmrInput): Promise<void> {
  const session = await requireAdmin();
  const bmrId = requireUuid(input.bmrId, "BMR id");
  const reason = requireString(input.reason, "Cancellation reason", 1000);

  const params: CancelBmrParams = { bmrId, reason, actorId: session.user.id };
  await cancelBmr(params);
  // Notification producer: runs only after cancel_bmr committed, and never
  // fails the completed cancellation. The BMR read is context for the message
  // only — its absence degrades the text, never the notification.
  let bmr: Awaited<ReturnType<typeof getBmr>> = null;
  try {
    bmr = await getBmr(bmrId);
  } catch (error) {
    console.error(
      JSON.stringify({
        level: "error",
        action: "notification-producer-context",
        entityType: "bmr_accounts",
        entityId: bmrId,
        error: error instanceof Error ? error.message : String(error),
      })
    );
  }
  await notifyBmrStatusChanged({
    recipientId: session.user.id,
    bmrId,
    status: "CANCELLED",
    bmrNumber: bmr?.bmr_number ?? null,
    reason,
  });
}

export interface LinkablePropertySearchInput {
  bmrId: string;
  query: string;
}

/**
 * Read-only search of properties that can be linked to a BMR (same project,
 * AVAILABLE, not already linked). Selecting/linking itself still goes through
 * `linkPlot` → `link_plot_to_bmr`, which remains the authoritative write path.
 */
export async function searchLinkableProperties(input: LinkablePropertySearchInput): Promise<BmrLinkableProperty[]> {
  await requireStaff();
  const bmrId = requireUuid(input.bmrId, "BMR id");
  const query = typeof input.query === "string" ? input.query : "";
  return searchBmrLinkableProperties(bmrId, query);
}

export interface CorrectBmrFinancialsInput {
  bmrId: string;
  bookingMoneyPayable: string;
  bookingMoneyPaid: string;
  installmentsPayable: string;
  installmentsPaid: string;
  devChargesPayable: string;
  devChargesPaid: string;
  regChargesPayable: string;
  regChargesPaid: string;
  totalPayable: string;
  totalPaid: string;
  reason: string;
}

/**
 * Full five-category financial correction via the `correct_bmr_financials`
 * RPC (00039). The RPC is server-authoritative: it validates every target
 * figure, syncs the installment schedule to the corrected installments
 * payable (paid installment rows are preserved), stores the signed deltas in
 * `financial_adjustments` — which the authoritative v_bmr_ledger adds to the
 * term/allocation-derived figures — and writes the audit entry. Payment and
 * refund history is never touched.
 */
export async function correctBmrFinancials(input: CorrectBmrFinancialsInput): Promise<void> {
  // Class A (normal operation): correct_bmr_financials runs
  // require_company_member (00070 §2 lists it as a normal operation); the RPC
  // remains server-authoritative and writes the audit entry itself.
  await requireCompanyMember();
  const bmrId = requireUuid(input.bmrId, "BMR id");
  const reason = requireString(input.reason, "Correction reason", 500);

  const supabase = await createClient();
  const { error } = await supabase.rpc("correct_bmr_financials", {
    p_bmr_id: bmrId,
    p_booking_money_payable: Number(requireAmount(input.bookingMoneyPayable, "Booking money payable")),
    p_booking_money_paid: Number(requireAmount(input.bookingMoneyPaid, "Booking money paid")),
    p_installments_payable: Number(requireAmount(input.installmentsPayable, "Installments payable")),
    p_installments_paid: Number(requireAmount(input.installmentsPaid, "Installments paid")),
    p_dev_charges_payable: Number(requireAmount(input.devChargesPayable, "Development charges payable")),
    p_dev_charges_paid: Number(requireAmount(input.devChargesPaid, "Development charges paid")),
    p_reg_charges_payable: Number(requireAmount(input.regChargesPayable, "Registration charges payable")),
    p_reg_charges_paid: Number(requireAmount(input.regChargesPaid, "Registration charges paid")),
    p_total_payable: Number(requireAmount(input.totalPayable, "Total payable")),
    p_total_paid: Number(requireAmount(input.totalPaid, "Total paid")),
    p_reason: reason,
  });
  if (error) throwOnError(error);
}

export interface EditBmrPropertyBookingMoneyInput {
  bmrPropertyId: string;
  bookingMoneyAmount: string;
  reason: string;
}

/**
 * Controlled correction of the booking money payable for one plot link via the
 * `edit_bmr_property_booking_money` RPC (00037). The RPC is server-authoritative:
 * it rejects amounts below the already-paid amount, preserves the received
 * amount, keeps historical rows intact (old link cancelled, new link created)
 * and writes the audit entry. Returns the (possibly new) bmr_properties id.
 */
export async function editBmrPropertyBookingMoney(
  input: EditBmrPropertyBookingMoneyInput
): Promise<string> {
  // Class A (normal operation): edit_bmr_property_booking_money runs
  // require_company_member (00070).
  await requireCompanyMember();
  const bmrPropertyId = requireUuid(input.bmrPropertyId, "BMR property id");
  const bookingMoneyAmount = Number(
    requireAmount(input.bookingMoneyAmount, "Booking money amount")
  );
  const reason = requireOptionalString(input.reason, 500);

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("edit_bmr_property_booking_money", {
    p_bmr_property_id: bmrPropertyId,
    p_booking_money_amount: bookingMoneyAmount,
    p_reason: reason ?? undefined,
  });
  if (error) throwOnError(error);
  return data as string;
}
