"use server";

import { generateBmrPdf, generatePropertyPdf, generatePaymentReceiptPdf, generateSettlementPdf, generateRefundReceiptPdf, type BmrPdfSection, type PropertyPdfSection, type PaymentReceiptPdfSection, type SettlementPdfSection, type RefundReceiptPdfSection, type PdfResult } from "@/lib/services/pdf.service";
import { fail, mapError, ok, type ActionResult } from "@/lib/server/errors";
import { createLogger, newRequestId } from "@/lib/server/logger";
import { requireUuid } from "@/lib/server/validation";

export async function bmrPdfAction(input: { bmrId: string; sections: BmrPdfSection[] }): Promise<ActionResult<PdfResult>> {
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  try {
    const result = await generateBmrPdf(requireUuid(input.bmrId, "BMR id"), input.sections);
    logger.info("bmr-pdf-generate", { bmrId: input.bmrId });
    return ok(result);
  } catch (error) {
    const mapped = mapError(error);
    logger.error("bmr-pdf-generate", mapped, { bmrId: input.bmrId });
    return fail(error);
  }
}

export async function propertyPdfAction(
  input: { propertyId: string; sections: PropertyPdfSection[] }
): Promise<ActionResult<PdfResult>> {
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  try {
    const result = await generatePropertyPdf(requireUuid(input.propertyId, "Property id"), input.sections);
    logger.info("property-pdf-generate", { propertyId: input.propertyId });
    return ok(result);
  } catch (error) {
    const mapped = mapError(error);
    logger.error("property-pdf-generate", mapped, { propertyId: input.propertyId });
    return fail(error);
  }
}

export async function paymentReceiptPdfAction(
  input: { paymentId: string; sections: PaymentReceiptPdfSection[] }
): Promise<ActionResult<PdfResult>> {
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  try {
    const result = await generatePaymentReceiptPdf(requireUuid(input.paymentId, "Payment id"), input.sections);
    logger.info("payment-receipt-pdf-generate", { paymentId: input.paymentId });
    return ok(result);
  } catch (error) {
    const mapped = mapError(error);
    logger.error("payment-receipt-pdf-generate", mapped, { paymentId: input.paymentId });
    return fail(error);
  }
}

export async function settlementPdfAction(
  input: { settlementPaymentId: string; sections: SettlementPdfSection[] }
): Promise<ActionResult<PdfResult>> {
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  try {
    const result = await generateSettlementPdf(requireUuid(input.settlementPaymentId, "Settlement id"), input.sections);
    logger.info("settlement-pdf-generate", { settlementPaymentId: input.settlementPaymentId });
    return ok(result);
  } catch (error) {
    const mapped = mapError(error);
    logger.error("settlement-pdf-generate", mapped, { settlementPaymentId: input.settlementPaymentId });
    return fail(error);
  }
}

export async function refundReceiptPdfAction(
  input: { refundId: string; sections: RefundReceiptPdfSection[] }
): Promise<ActionResult<PdfResult>> {
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  try {
    const result = await generateRefundReceiptPdf(requireUuid(input.refundId, "Refund id"), input.sections);
    logger.info("refund-receipt-pdf-generate", { refundId: input.refundId });
    return ok(result);
  } catch (error) {
    const mapped = mapError(error);
    logger.error("refund-receipt-pdf-generate", mapped, { refundId: input.refundId });
    return fail(error);
  }
}
