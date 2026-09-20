export const BMR_PDF_SECTIONS = [
  { key: "customer", label: "Customer Information" },
  { key: "bmr", label: "BMR Information" },
  { key: "properties", label: "Property Information" },
  { key: "financial", label: "Financial Summary" },
  { key: "installments", label: "Installment Summary" },
  { key: "ownership", label: "Ownership Information" },
  { key: "devCharges", label: "Development Charges" },
  { key: "payments", label: "Payment History" },
  { key: "documents", label: "Documents" },
] as const;

export type BmrPdfSection = (typeof BMR_PDF_SECTIONS)[number]["key"];

export const PROPERTY_PDF_SECTIONS = [
  { key: "properties", label: "Property Information" },
  { key: "customer", label: "Current Customer / BMR" },
  { key: "financial", label: "Financial Summary" },
  { key: "ownership", label: "Ownership / Booking History" },
] as const;

export type PropertyPdfSection = (typeof PROPERTY_PDF_SECTIONS)[number]["key"];

export const PAYMENT_RECEIPT_PDF_SECTIONS = [
  { key: "header", label: "Receipt Header" },
  { key: "payment", label: "Payment Details" },
  { key: "customer", label: "Customer / BMR" },
  { key: "financial", label: "Financial Information" },
  { key: "allocations", label: "Allocation Breakdown" },
  { key: "recordedBy", label: "Recorded By" },
] as const;

export type PaymentReceiptPdfSection = (typeof PAYMENT_RECEIPT_PDF_SECTIONS)[number]["key"];

export const SETTLEMENT_PDF_SECTIONS = [
  { key: "settlement", label: "Settlement Information" },
  { key: "financial", label: "Financial Summary" },
  { key: "allocations", label: "Allocation Summary" },
  { key: "refunds", label: "Refunds" },
  { key: "audit", label: "Audit Information" },
] as const;

export type SettlementPdfSection = (typeof SETTLEMENT_PDF_SECTIONS)[number]["key"];

export const REFUND_RECEIPT_PDF_SECTIONS = [
  { key: "header", label: "Receipt Header" },
  { key: "refund", label: "Refund Details" },
  { key: "customer", label: "Customer / BMR" },
  { key: "payment", label: "Original Payment" },
  { key: "allocations", label: "Reversed Allocations" },
  { key: "approval", label: "Approval & Record" },
] as const;

export type RefundReceiptPdfSection = (typeof REFUND_RECEIPT_PDF_SECTIONS)[number]["key"];

export interface PdfResult {
  filename: string;
  base64: string;
}
