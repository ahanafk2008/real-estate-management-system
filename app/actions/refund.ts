"use server";

import { requireAdmin, requireStaff } from "@/lib/server/auth";
import { cancel, create, type CancelRefundInput, type CreateRefundInput } from "@/lib/services/refund.service";
import { fail, mapError, NotFoundError, ok, type ActionResult } from "@/lib/server/errors";
import { createLogger, newRequestId } from "@/lib/server/logger";
import { getRefund, listRefundAllocations } from "@/lib/repositories/refund.repository";
import { getPayment, listPaymentAllocations } from "@/lib/repositories/payment.repository";
import { getLedger } from "@/lib/repositories/ledger.repository";
import { getCustomer } from "@/lib/repositories/customer.repository";
import { getInstallmentsByIds } from "@/lib/repositories/installment.repository";
import { getDevChargesByIds } from "@/lib/repositories/devCharge.repository";
import { getBmrPropertiesByIds } from "@/lib/repositories/bmr.repository";
import { getPropertiesByIds } from "@/lib/repositories/property.repository";
import { getProfilesByIds } from "@/lib/repositories/profile.repository";
import type { RefundDetails } from "@/lib/refunds/display";

export async function refundCreateAction(
  input: CreateRefundInput
): Promise<ActionResult<{ refundId: string }>> {
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  try {
    await requireAdmin();
    const refundId = await create(input);
    logger.info("refund-create", { paymentId: input.paymentId });
    return ok({ refundId });
  } catch (error) {
    const mapped = mapError(error);
    logger.error("refund-create", mapped, { paymentId: input.paymentId });
    return fail(error);
  }
}

export async function refundCancelAction(
  input: CancelRefundInput
): Promise<ActionResult<{ refundId: string }>> {
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  try {
    await requireAdmin();
    await cancel(input);
    logger.info("refund-cancel", { refundId: input.refundId });
    return ok({ refundId: input.refundId });
  } catch (error) {
    const mapped = mapError(error);
    logger.error("refund-cancel", mapped, { refundId: input.refundId });
    return fail(error);
  }
}

/**
 * Read-only detail payload for one refund, loaded on demand when the user opens
 * the details dialog. All values are server-derived from authoritative
 * database rows; the client only renders them.
 */
export async function getRefundDetailsAction(input: {
  refundId: string;
}): Promise<ActionResult<{ details: RefundDetails }>> {
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  try {
    await requireStaff();
    const refund = await getRefund(input.refundId);
    if (!refund) {
      return fail(new NotFoundError("Refund not found."));
    }

    const [allocations, payment] = await Promise.all([
      listRefundAllocations(refund.id),
      getPayment(refund.payment_id),
    ]);
    const ledger = await getLedger(refund.bmr_id);
    const [customer, paymentAllocations] = await Promise.all([
      ledger?.customer_id ? getCustomer(ledger.customer_id) : Promise.resolve(null),
      payment ? listPaymentAllocations(payment.id) : Promise.resolve([]),
    ]);
    const allocMap = new Map(paymentAllocations.map((a) => [a.id, a]));

    // Label lookups span every refund line, including the REVERSED rows of a
    // cancelled refund — otherwise a cancelled refund's history lines all
    // degrade to the generic "Allocation" fallback label.
    const [installments, devCharges, bmrProps, profiles] = await Promise.all([
      getInstallmentsByIds(
        allocations.map((a) => allocMap.get(a.payment_allocation_id)?.installment_id ?? "").filter(Boolean)
      ),
      getDevChargesByIds(
        allocations.map((a) => allocMap.get(a.payment_allocation_id)?.development_charge_id ?? "").filter(Boolean)
      ),
      getBmrPropertiesByIds(
        allocations.map((a) => allocMap.get(a.payment_allocation_id)?.bmr_property_id ?? "").filter(Boolean)
      ),
      getProfilesByIds([refund.approved_by, refund.recorded_by]),
    ]);
    const properties = await getPropertiesByIds(bmrProps.map((p) => p.property_id));
    const propertyMap = new Map(properties.map((p) => [p.id, p]));
    const instMap = new Map(installments.map((i) => [i.id, i]));
    const devMap = new Map(devCharges.map((d) => [d.id, d]));
    const propLinkMap = new Map(bmrProps.map((b) => [b.id, b]));
    const profileMap = new Map(profiles.map((p) => [p.id, p]));

    function allocLabel(paymentAllocationId: string): string {
      const a = allocMap.get(paymentAllocationId);
      if (!a) return "Allocation";
      if (a.allocation_type === "INSTALLMENT") {
        return `Installment ${instMap.get(a.installment_id ?? "")?.installment_no ?? "—"}`;
      }
      if (a.allocation_type === "DEV_CHARGE") {
        return devMap.get(a.development_charge_id ?? "")?.label ?? "Development charge";
      }
      const bp = propLinkMap.get(a.bmr_property_id ?? "");
      return `Booking money — Plot ${propertyMap.get(bp?.property_id ?? "")?.plot_number ?? "—"}`;
    }

    const details: RefundDetails = {
      id: refund.id,
      status: refund.status,
      amount: refund.amount,
      refundDate: refund.refund_date,
      method: refund.method,
      chequeNumber: refund.cheque_number,
      chequeDate: refund.cheque_date,
      bankName: refund.bank_name,
      mobileBankingProvider: refund.mobile_banking_provider,
      transactionReference: refund.transaction_reference,
      reason: refund.reason,
      createdAt: refund.created_at,
      updatedAt: refund.updated_at,
      cancelledAt: refund.cancelled_at,
      approvedByName: profileMap.get(refund.approved_by)?.full_name ?? null,
      recordedByName: profileMap.get(refund.recorded_by)?.full_name ?? null,
      payment: payment
        ? {
            id: payment.id,
            receiptNumber: payment.receipt_number,
            method: payment.method,
            paymentDate: payment.payment_date,
            status: payment.status,
          }
        : null,
      bmr:
        ledger?.bmr_id != null && ledger.bmr_number != null
          ? { id: ledger.bmr_id, bmrNumber: ledger.bmr_number }
          : null,
      customerId: customer?.id ?? null,
      customerName: customer?.full_name ?? null,
      allocations: allocations.map((a) => ({
        id: a.id,
        label: allocLabel(a.payment_allocation_id),
        amount: a.amount,
        status: a.status,
      })),
    };

    logger.info("get-refund-details", { refundId: input.refundId });
    return ok({ details });
  } catch (error) {
    const mapped = mapError(error);
    logger.error("get-refund-details", mapped, { refundId: input.refundId });
    return fail(error);
  }
}