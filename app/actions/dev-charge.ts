"use server";

import { requireStaff } from "@/lib/server/auth";
import { create } from "@/lib/services/devCharge.service";
import { getDevCharge } from "@/lib/repositories/devCharge.repository";
import { getBmr, getBmrPropertiesByIds } from "@/lib/repositories/bmr.repository";
import { getCustomer } from "@/lib/repositories/customer.repository";
import { getProject } from "@/lib/repositories/project.repository";
import { getPropertiesByIds } from "@/lib/repositories/property.repository";
import { listDevChargeAllocations } from "@/lib/repositories/payment.repository";
import { devChargePaymentState, type DevChargeDetails } from "@/lib/devcharges/display";
import { fail, mapError, NotFoundError, ok, type ActionResult } from "@/lib/server/errors";
import { createLogger, newRequestId } from "@/lib/server/logger";

/**
 * Read-only detail payload for one development charge, loaded on demand when the
 * user opens the details dialog. All financial values are server-derived from
 * the authoritative ledger-maintained columns; the client only renders them.
 */
export async function getDevChargeDetailsAction(input: {
  devChargeId: string;
}): Promise<ActionResult<{ details: DevChargeDetails }>> {
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  try {
    await requireStaff();
    const charge = await getDevCharge(input.devChargeId);
    if (!charge) {
      return fail(new NotFoundError("Development charge not found."));
    }

    const [bmr, allocations] = await Promise.all([
      getBmr(charge.bmr_id),
      listDevChargeAllocations(charge.id),
    ]);
    const [customer, project, property] = await Promise.all([
      bmr ? getCustomer(bmr.customer_id) : Promise.resolve(null),
      bmr ? getProject(bmr.project_id) : Promise.resolve(null),
      charge.bmr_property_id
        ? getBmrPropertiesByIds([charge.bmr_property_id]).then(async (links) => {
            if (!links[0]) return null;
            const props = await getPropertiesByIds([links[0].property_id]);
            return props[0] ?? null;
          })
        : Promise.resolve(null),
    ]);

    const details: DevChargeDetails = {
      id: charge.id,
      label: charge.label,
      status: charge.status,
      amount: charge.amount_due,
      paidAmount: charge.paid_amount,
      outstanding: charge.amount_due - charge.paid_amount,
      paymentState: devChargePaymentState(charge),
      createdAt: charge.created_at,
      updatedAt: charge.updated_at,
      bmr: bmr ? { id: bmr.id, bmrNumber: bmr.bmr_number } : null,
      customerId: customer?.id ?? null,
      customerName: customer?.full_name ?? null,
      projectId: project?.id ?? null,
      projectName: project?.name ?? null,
      bmrPropertyId: charge.bmr_property_id,
      property: property ? { id: property.id, plotNumber: property.plot_number } : null,
      payments: allocations.map((a) => ({
        id: a.id,
        amount: a.amount,
        status: a.status,
        createdAt: a.createdAt,
        payment: a.payment
          ? {
              id: a.payment.id,
              reference:
                a.payment.receiptNumber ?? a.payment.chequeNumber ?? a.payment.transactionReference,
              method: a.payment.method,
              paymentDate: a.payment.paymentDate,
              status: a.payment.status,
            }
          : null,
      })),
    };

    logger.info("get-dev-charge-details", { devChargeId: input.devChargeId });
    return ok({ details });
  } catch (error) {
    const mapped = mapError(error);
    logger.error("get-dev-charge-details", mapped, { devChargeId: input.devChargeId });
    return fail(error);
  }
}
export async function devChargeCreateAction(
  prevState: ActionResult<{ chargeId: string }> | null,
  formData: FormData
): Promise<ActionResult<{ chargeId: string }>> {
  void prevState;
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  const input = {
    bmrId: String(formData.get("bmrId") ?? ""),
    label: String(formData.get("label") ?? ""),
    amountDue: String(formData.get("amountDue") ?? ""),
  };
  try {
    const chargeId = await create(input);
    logger.info("dev-charge-create", { bmrId: input.bmrId, chargeId });
    return ok({ chargeId });
  } catch (error) {
    const mapped = mapError(error);
    logger.error("dev-charge-create", mapped, { bmrId: input.bmrId });
    return fail(error);
  }
}
