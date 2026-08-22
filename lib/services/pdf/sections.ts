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

export interface PdfResult {
  filename: string;
  base64: string;
}
