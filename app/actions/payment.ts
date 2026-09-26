"use server";

import {
  bounce,
  cancel,
  edit,
  record,
  type BouncePaymentInput,
  type CancelPaymentInput,
  type EditPaymentInput,
  type RecordPaymentInput,
} from "@/lib/services/payment.service";
import { AppError, fail, mapError, ok, type ActionResult } from "@/lib/server/errors";
import { createLogger, newRequestId } from "@/lib/server/logger";
import { paymentRecordFailureMessage } from "@/lib/services/payment-failure";
import { getBmr } from "@/lib/repositories/bmr.repository";
import { getLedger } from "@/lib/repositories/ledger.repository";
import { getCustomer } from "@/lib/repositories/customer.repository";
import { getProject } from "@/lib/repositories/project.repository";
import { getInstallmentSchedule } from "@/lib/repositories/installment.repository";
import { listDevelopmentCharges } from "@/lib/repositories/devCharge.repository";
import { listBmrProperties } from "@/lib/repositories/bmr.repository";
import { getPropertiesByIds } from "@/lib/repositories/property.repository";
import type { Target } from "@/app/(app)/financial/payments/types";

export async function paymentRecordAction(
  input: RecordPaymentInput
): Promise<ActionResult<{ paymentId: string }>> {
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  try {
    const paymentId = await record(input);
    logger.info("payment-record", { bmrId: input.bmrId });
    return ok({ paymentId });
  } catch (error) {
    const mapped = mapError(error);
    // D-3: the log keeps the raw message for diagnostics; the client only
    // ever receives the sanitized user-facing copy built below.
    logger.error("payment-record", mapped, { bmrId: input.bmrId });
    return fail(new AppError(mapped.code, paymentRecordFailureMessage(mapped)));
  }
}

export async function paymentEditAction(
  input: EditPaymentInput
): Promise<ActionResult<{ paymentId: string }>> {
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  try {
    await edit(input);
    logger.info("payment-edit", { paymentId: input.paymentId });
    return ok({ paymentId: input.paymentId });
  } catch (error) {
    const mapped = mapError(error);
    logger.error("payment-edit", mapped, { paymentId: input.paymentId });
    return fail(error);
  }
}

export async function paymentCancelAction(
  input: CancelPaymentInput
): Promise<ActionResult<{ paymentId: string }>> {
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  try {
    await cancel(input);
    logger.info("payment-cancel", { paymentId: input.paymentId });
    return ok({ paymentId: input.paymentId });
  } catch (error) {
    const mapped = mapError(error);
    logger.error("payment-cancel", mapped, { paymentId: input.paymentId });
    return fail(error);
  }
}

export async function paymentBounceAction(
  input: BouncePaymentInput
): Promise<ActionResult<{ paymentId: string }>> {
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  try {
    await bounce(input);
    logger.info("payment-bounce", { paymentId: input.paymentId });
    return ok({ paymentId: input.paymentId });
  } catch (error) {
    const mapped = mapError(error);
    logger.error("payment-bounce", mapped, { paymentId: input.paymentId });
    return fail(error);
  }
}

export interface RecordPaymentInitialData {
  bmrId: string;
  bmrNumber: number;
  customerName: string;
  projectName: string;
  ledger: { payable: number; paid: number; remaining: number };
  targets: Target[];
}

export async function getRecordPaymentInitialData(
  bmrId: string
): Promise<ActionResult<RecordPaymentInitialData>> {
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  try {
    const [bmr, ledger] = await Promise.all([getBmr(bmrId), getLedger(bmrId)]);
    if (!bmr || !ledger) {
      return fail(new Error("BMR not found"));
    }

    const [customer, project, installments, devCharges, links] = await Promise.all([
      getCustomer(ledger.customer_id),
      getProject(bmr.project_id),
      getInstallmentSchedule(bmrId),
      listDevelopmentCharges(bmrId),
      listBmrProperties(bmrId),
    ]);

    const properties = await getPropertiesByIds(links.map((l) => l.property_id));
    const propertyMap = new Map(properties.map((p) => [p.id, p]));

    const targets: Target[] = [];
    for (const link of links) {
      const available = link.booking_money_amount - link.booking_money_received;
      if (available > 0) {
        targets.push({
          key: `booking:${link.id}`,
          type: "BOOKING",
          targetId: link.id,
          bmrPropertyId: link.id,
          label: `Booking money — Plot ${propertyMap.get(link.property_id)?.plot_number ?? "—"}`,
          available,
          fixed: false,
        });
      }
    }
    for (const i of installments) {
      const available = i.amount - i.paid_amount;
      if (i.status === "ACTIVE" && available > 0) {
        targets.push({
          key: `inst:${i.id}`,
          type: "INSTALLMENT",
          targetId: i.id,
          bmrPropertyId: null,
          label: `Installment ${i.installment_no}`,
          available,
          fixed: false,
        });
      }
    }
    for (const d of devCharges) {
      const available = d.amount_due - d.paid_amount;
      if (d.status === "ACTIVE" && available > 0) {
        targets.push({
          key: `dev:${d.id}`,
          type: "DEV_CHARGE",
          targetId: d.id,
          bmrPropertyId: null,
          label: d.label ?? "Development charge",
          available,
          fixed: false,
        });
      }
    }

    return ok({
      bmrId: bmr.id,
      bmrNumber: bmr.bmr_number,
      customerName: customer?.full_name ?? "—",
      projectName: project?.name ?? "—",
      ledger: { payable: ledger.total_payable, paid: ledger.total_paid, remaining: ledger.remaining },
      targets,
    });
  } catch (error) {
    const mapped = mapError(error);
    logger.error("record-payment-initial-data", mapped, { bmrId });
    return fail(error);
  }
}
