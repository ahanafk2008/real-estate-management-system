"use server";

import { requireCompanyMember } from "@/lib/server/auth";
import { editDevCharge } from "@/lib/services/devCharge.service";
import { correctBmrFinancials, editBmrPropertyBookingMoney } from "@/lib/services/bmr.service";
import { editInstallmentSchedule } from "@/lib/services/installment.service";
import { fail, mapError, ok, type ActionResult } from "@/lib/server/errors";
import { createLogger, newRequestId } from "@/lib/server/logger";
import { requireAmount, requireOptionalString, requireUuid } from "@/lib/server/validation";

export interface EditDevChargeActionInput {
  chargeId: string;
  label: string;
  amountDue: string;
  reason: string;
}

export async function devChargeEditAction(
  prevState: ActionResult<{ chargeId: string }> | null,
  formData: FormData
): Promise<ActionResult<{ chargeId: string }>> {
  void prevState;
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  try {
    // Class A (normal operation): company members edit operational financial data.
    await requireCompanyMember();
    const chargeId = requireUuid(String(formData.get("chargeId") ?? ""), "Charge id");
    const label = requireOptionalString(String(formData.get("label") ?? ""), 200) ?? "";
    const amountDue = Number(requireAmount(String(formData.get("amountDue") ?? ""), "Amount due"));
    const reason = requireOptionalString(String(formData.get("reason") ?? ""), 500) ?? "";

    await editDevCharge({ chargeId, label, amountDue: String(amountDue), reason });

    logger.info("dev-charge-edit", { chargeId });
    return ok({ chargeId });
  } catch (error) {
    const mapped = mapError(error);
    logger.error("dev-charge-edit", mapped, { chargeId: String(formData.get("chargeId") ?? "") });
    return fail(error);
  }
}

export interface EditBmrPropertyBookingMoneyActionInput {
  bmrPropertyId: string;
  bookingMoneyAmount: string;
  reason: string;
}

export async function bmrPropertyBookingMoneyEditAction(
  prevState: ActionResult<{ bmrPropertyId: string }> | null,
  formData: FormData
): Promise<ActionResult<{ bmrPropertyId: string }>> {
  void prevState;
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  try {
    // Class A (normal operation): company members edit operational financial data.
    await requireCompanyMember();
    const bmrPropertyId = requireUuid(String(formData.get("bmrPropertyId") ?? ""), "BMR property id");
    const bookingMoneyAmount = Number(requireAmount(String(formData.get("bookingMoneyAmount") ?? ""), "Booking money amount"));
    const reason = requireOptionalString(String(formData.get("reason") ?? ""), 500) ?? "";

    const newId = await editBmrPropertyBookingMoney({ bmrPropertyId, bookingMoneyAmount: String(bookingMoneyAmount), reason });

    logger.info("bmr-property-booking-money-edit", { bmrPropertyId, newId });
    return ok({ bmrPropertyId: newId });
  } catch (error) {
    const mapped = mapError(error);
    logger.error("bmr-property-booking-money-edit", mapped, { bmrPropertyId: String(formData.get("bmrPropertyId") ?? "") });
    return fail(error);
  }
}

export interface EditInstallmentScheduleActionInput {
  bmrId: string;
  installmentAmount: string;
  reason: string;
}

export async function installmentScheduleEditAction(
  prevState: ActionResult<{ bmrId: string }> | null,
  formData: FormData
): Promise<ActionResult<{ bmrId: string }>> {
  void prevState;
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  try {
    // Class A (normal operation): company members edit operational financial data.
    await requireCompanyMember();
    const bmrId = requireUuid(String(formData.get("bmrId") ?? ""), "BMR id");
    const installmentAmount = Number(requireAmount(String(formData.get("installmentAmount") ?? ""), "Installment amount"));
    const reason = requireOptionalString(String(formData.get("reason") ?? ""), 500) ?? "";

    await editInstallmentSchedule({ bmrId, installmentAmount: String(installmentAmount), reason });

    logger.info("installment-schedule-edit", { bmrId });
    return ok({ bmrId });
  } catch (error) {
    const mapped = mapError(error);
    logger.error("installment-schedule-edit", mapped, { bmrId: String(formData.get("bmrId") ?? "") });
    return fail(error);
  }
}
export interface BmrFinancialCorrectionActionInput {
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
 * Edit Financials — full five-category financial correction (Booking Money,
 * Installments, Development Charges, Registration Charges and Total, each
 * Payable + Paid). Runs the server-authoritative `correct_bmr_financials`
 * RPC: every figure is validated, the installment schedule is kept consistent
 * with the corrected payable, the correction lands in the authoritative ledger
 * (financial_adjustments feeding v_bmr_ledger) and the audit log. Historical
 * payments, allocations, refunds and receipts are never modified.
 */
export async function bmrFinancialCorrectionAction(
  prevState: ActionResult<{ bmrId: string }> | null,
  formData: FormData
): Promise<ActionResult<{ bmrId: string }>> {
  void prevState;
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  try {
    // Class A (normal operation): company members edit operational financial data.
    await requireCompanyMember();
    const input = {
      bmrId: String(formData.get("bmrId") ?? ""),
      bookingMoneyPayable: String(formData.get("bookingMoneyPayable") ?? ""),
      bookingMoneyPaid: String(formData.get("bookingMoneyPaid") ?? ""),
      installmentsPayable: String(formData.get("installmentsPayable") ?? ""),
      installmentsPaid: String(formData.get("installmentsPaid") ?? ""),
      devChargesPayable: String(formData.get("devChargesPayable") ?? ""),
      devChargesPaid: String(formData.get("devChargesPaid") ?? ""),
      regChargesPayable: String(formData.get("regChargesPayable") ?? ""),
      regChargesPaid: String(formData.get("regChargesPaid") ?? ""),
      totalPayable: String(formData.get("totalPayable") ?? ""),
      totalPaid: String(formData.get("totalPaid") ?? ""),
      reason: String(formData.get("reason") ?? ""),
    };

    await correctBmrFinancials(input);

    logger.info("bmr-financial-correction", { bmrId: input.bmrId });
    return ok({ bmrId: input.bmrId });
  } catch (error) {
    const mapped = mapError(error);
    logger.error("bmr-financial-correction", mapped, { bmrId: String(formData.get("bmrId") ?? "") });
    return fail(error);
  }
}
