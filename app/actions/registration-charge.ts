"use server";

import { requireStaff } from "@/lib/server/auth";
import { create, update, voidCharge } from "@/lib/services/registrationCharge.service";
import { getRegistrationCharge } from "@/lib/repositories/registrationCharge.repository";
import { getBmr } from "@/lib/repositories/bmr.repository";
import { getCustomer } from "@/lib/repositories/customer.repository";
import { getProject } from "@/lib/repositories/project.repository";
import { listRegistrationChargeAllocations } from "@/lib/repositories/payment.repository";
import { listAuditLogs } from "@/lib/repositories/audit.repository";
import {
  registrationChargeOutstanding,
  registrationChargePaymentState,
  registrationChargeTypeLabel,
  type RegistrationChargeDetails,
} from "@/lib/registrations/display";
import { fail, mapError, NotFoundError, ok, type ActionResult } from "@/lib/server/errors";
import { createLogger, newRequestId } from "@/lib/server/logger";

/**
 * Read-only detail payload for one registration charge, loaded on demand when
 * the user opens the history/details dialog. All financial values are
 * server-derived from the authoritative ledger-maintained columns; the client
 * only renders them.
 */
export async function getRegistrationChargeDetailsAction(input: {
  registrationChargeId: string;
}): Promise<ActionResult<{ details: RegistrationChargeDetails }>> {
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  try {
    await requireStaff();
    const charge = await getRegistrationCharge(input.registrationChargeId);
    if (!charge) {
      return fail(new NotFoundError("Registration charge not found."));
    }

    const [bmr, allocations] = await Promise.all([
      getBmr(charge.bmr_id),
      listRegistrationChargeAllocations(charge.id),
    ]);

    // Audit history is admin-only, mirroring the global audit-log access rule.
    const session = await requireStaff();
    const history = session.profile.role === "ADMIN"
      ? (await listAuditLogs({ entityType: "registration_charges", entityId: charge.id, pageSize: 50 })).rows.map(
          (l) => ({ id: l.id, action: l.action, summary: l.summary, createdAt: l.created_at })
        )
      : undefined;

    const [customer, project] = await Promise.all([
      bmr ? getCustomer(bmr.customer_id) : Promise.resolve(null),
      bmr ? getProject(bmr.project_id) : Promise.resolve(null),
    ]);

    const details: RegistrationChargeDetails = {
      id: charge.id,
      chargeType: charge.charge_type,
      chargeTypeLabel: registrationChargeTypeLabel(charge.charge_type),
      description: charge.description,
      status: charge.status,
      amount: charge.amount,
      paidAmount: charge.paid_amount,
      outstanding: registrationChargeOutstanding(charge),
      dueDate: charge.due_date,
      paymentState: registrationChargePaymentState(charge),
      createdAt: charge.created_at,
      updatedAt: charge.updated_at,
      bmr: bmr ? { id: bmr.id, bmrNumber: bmr.bmr_number } : null,
      customerId: customer?.id ?? null,
      customerName: customer?.full_name ?? null,
      projectId: project?.id ?? null,
      projectName: project?.name ?? null,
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
      history,
    };

    logger.info("get-registration-charge-details", { registrationChargeId: input.registrationChargeId });
    return ok({ details });
  } catch (error) {
    const mapped = mapError(error);
    logger.error("get-registration-charge-details", mapped, { registrationChargeId: input.registrationChargeId });
    return fail(error);
  }
}

export async function registrationChargeCreateAction(
  prevState: ActionResult<{ chargeId: string }> | null,
  formData: FormData
): Promise<ActionResult<{ chargeId: string }>> {
  void prevState;
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  const input = {
    bmrId: String(formData.get("bmrId") ?? ""),
    chargeType: String(formData.get("chargeType") ?? ""),
    description: String(formData.get("description") ?? ""),
    amount: String(formData.get("amount") ?? ""),
    dueDate: String(formData.get("dueDate") ?? ""),
  };
  try {
    const chargeId = await create(input);
    logger.info("registration-charge-create", { bmrId: input.bmrId, chargeId });
    return ok({ chargeId });
  } catch (error) {
    const mapped = mapError(error);
    logger.error("registration-charge-create", mapped, { bmrId: input.bmrId });
    return fail(error);
  }
}

export async function registrationChargeUpdateAction(
  prevState: ActionResult<{ chargeId: string }> | null,
  formData: FormData
): Promise<ActionResult<{ chargeId: string }>> {
  void prevState;
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  const input = {
    chargeId: String(formData.get("chargeId") ?? ""),
    chargeType: String(formData.get("chargeType") ?? ""),
    description: String(formData.get("description") ?? ""),
    amount: String(formData.get("amount") ?? ""),
    dueDate: String(formData.get("dueDate") ?? ""),
    reason: String(formData.get("reason") ?? ""),
  };
  try {
    await update(input);
    logger.info("registration-charge-update", { chargeId: input.chargeId });
    return ok({ chargeId: input.chargeId });
  } catch (error) {
    const mapped = mapError(error);
    logger.error("registration-charge-update", mapped, { chargeId: input.chargeId });
    return fail(error);
  }
}

export async function registrationChargeVoidAction(
  prevState: ActionResult<{ chargeId: string }> | null,
  formData: FormData
): Promise<ActionResult<{ chargeId: string }>> {
  void prevState;
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  const input = {
    chargeId: String(formData.get("chargeId") ?? ""),
    reason: String(formData.get("reason") ?? ""),
  };
  try {
    await voidCharge(input);
    logger.info("registration-charge-void", { chargeId: input.chargeId });
    return ok({ chargeId: input.chargeId });
  } catch (error) {
    const mapped = mapError(error);
    logger.error("registration-charge-void", mapped, { chargeId: input.chargeId });
    return fail(error);
  }
}


