"use server";

import { requireStaff } from "@/lib/server/auth";
import { getInstallment } from "@/lib/repositories/installment.repository";
import { getBmr } from "@/lib/repositories/bmr.repository";
import { getCustomer } from "@/lib/repositories/customer.repository";
import { getProject } from "@/lib/repositories/project.repository";
import { listInstallmentAllocations } from "@/lib/repositories/payment.repository";
import { installmentPaymentState, type InstallmentDetails } from "@/lib/installments/display";
import { fail, mapError, NotFoundError, ok, type ActionResult } from "@/lib/server/errors";
import { createLogger, newRequestId } from "@/lib/server/logger";

/**
 * Read-only detail payload for one installment, loaded on demand when the user
 * opens the details dialog. All financial values are server-derived from the
 * authoritative ledger-maintained columns; the client only renders them.
 */
export async function getInstallmentDetailsAction(input: {
  installmentId: string;
}): Promise<ActionResult<{ details: InstallmentDetails }>> {
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  try {
    await requireStaff();
    const installment = await getInstallment(input.installmentId);
    if (!installment) {
      return fail(new NotFoundError("Installment not found."));
    }

    const [bmr, allocations] = await Promise.all([
      getBmr(installment.bmr_id),
      listInstallmentAllocations(installment.id),
    ]);
    const [customer, project] = bmr
      ? await Promise.all([getCustomer(bmr.customer_id), getProject(bmr.project_id)])
      : [null, null];

    const details: InstallmentDetails = {
      id: installment.id,
      installmentNo: installment.installment_no,
      status: installment.status,
      amount: installment.amount,
      paidAmount: installment.paid_amount,
      outstanding: installment.amount - installment.paid_amount,
      paymentState: installmentPaymentState(installment),
      createdAt: installment.created_at,
      bmr: bmr
        ? {
            id: bmr.id,
            bmrNumber: bmr.bmr_number,
            installmentCount: bmr.installment_count,
            generatedAt: bmr.generated_at,
          }
        : null,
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
    };

    logger.info("get-installment-details", { installmentId: input.installmentId });
    return ok({ details });
  } catch (error) {
    const mapped = mapError(error);
    logger.error("get-installment-details", mapped, { installmentId: input.installmentId });
    return fail(error);
  }
}
