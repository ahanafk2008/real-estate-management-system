import type { RegistrationChargeRow } from "@/lib/repositories/registrationCharge.repository";

/**
 * Supported registration-charge taxonomy. The DB enforces the same set with a
 * CHECK constraint; government fee rates are deliberately NOT part of this —
 * the admin always enters the actual charge amount.
 */
export const REGISTRATION_CHARGE_TYPES = [
  "REGISTRATION_FEE",
  "STAMP_DUTY",
  "LOCAL_GOVERNMENT_TAX",
  "VAT_TAX",
  "MUTATION_NAMJARI",
  "DOCUMENT_DEED",
  "ADJUSTMENT_DISCOUNT",
  "OTHER",
] as const;

export type RegistrationChargeType = (typeof REGISTRATION_CHARGE_TYPES)[number];

export const REGISTRATION_CHARGE_TYPE_LABELS: Record<RegistrationChargeType, string> = {
  REGISTRATION_FEE: "Registration Fee",
  STAMP_DUTY: "Stamp Duty",
  LOCAL_GOVERNMENT_TAX: "Local Government Tax",
  VAT_TAX: "VAT / Applicable Tax",
  MUTATION_NAMJARI: "Mutation / Namjari Fee",
  DOCUMENT_DEED: "Document / Deed Fee",
  ADJUSTMENT_DISCOUNT: "Adjustment / Discount",
  OTHER: "Other Registration Cost",
};

export function registrationChargeTypeLabel(chargeType: string): string {
  return (
    REGISTRATION_CHARGE_TYPE_LABELS[chargeType as RegistrationChargeType] ??
    chargeType.replace(/_/g, " ").toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase())
  );
}

/**
 * Presentational payment state derived from the authoritative ledger-maintained
 * columns (amount, paid_amount) and the record lifecycle status — the same rule
 * as development charges. The record status (ACTIVE/CANCELLED) is a separate
 * concept and is never presented as a payment state.
 */
export type RegistrationChargePaymentState = "CANCELLED" | "PAID" | "PARTIALLY_PAID" | "UNPAID";

export function registrationChargePaymentState(
  charge: Pick<RegistrationChargeRow, "status" | "amount" | "paid_amount">
): RegistrationChargePaymentState {
  if (charge.status === "CANCELLED") return "CANCELLED";
  if (charge.paid_amount >= charge.amount) return "PAID";
  if (charge.paid_amount > 0) return "PARTIALLY_PAID";
  return "UNPAID";
}

/**
 * Per-row outstanding. ADJUSTMENT_DISCOUNT rows reduce the BMR payable at the
 * ledger level and can never receive money, so their outstanding is 0.
 */
export function registrationChargeOutstanding(
  charge: Pick<RegistrationChargeRow, "amount" | "paid_amount">
): number {
  if (charge.amount - charge.paid_amount <= 0) return 0;
  return charge.amount - charge.paid_amount;
}

export interface RegistrationChargePaymentHistoryItem {
  id: string;
  amount: number;
  status: string;
  createdAt: string;
  payment: {
    id: string;
    reference: string | null;
    method: string;
    paymentDate: string;
    status: string;
  } | null;
}

export interface RegistrationChargeHistoryItem {
  id: string;
  action: string;
  summary: string | null;
  createdAt: string;
}

export interface RegistrationChargeDetails {
  id: string;
  chargeType: string;
  chargeTypeLabel: string;
  description: string | null;
  status: string;
  amount: number;
  paidAmount: number;
  outstanding: number;
  dueDate: string | null;
  paymentState: RegistrationChargePaymentState;
  createdAt: string;
  updatedAt: string;
  bmr: {
    id: string;
    bmrNumber: string;
  } | null;
  customerId: string | null;
  customerName: string | null;
  projectId: string | null;
  projectName: string | null;
  payments: RegistrationChargePaymentHistoryItem[];
  /**
   * Audit trail for this charge (create/edit/void), populated for admins only —
   * the same access rule as the global audit log. Server-derived; the client
   * only renders it.
   */
  history?: RegistrationChargeHistoryItem[];
}
