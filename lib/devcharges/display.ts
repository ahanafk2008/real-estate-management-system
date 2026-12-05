import type { DevChargeRow } from "@/lib/repositories/devCharge.repository";

/**
 * Presentational payment state derived from the authoritative ledger-maintained
 * columns (amount_due, paid_amount) and the record lifecycle status. This is the
 * single definition shared by the Development Charges table and the details
 * action — the record lifecycle status (ACTIVE/CANCELLED) is a separate concept
 * and is never presented as a payment state.
 */
export type DevChargePaymentState = "CANCELLED" | "PAID" | "PARTIALLY_PAID" | "UNPAID";

export function devChargePaymentState(
  charge: Pick<DevChargeRow, "status" | "amount_due" | "paid_amount">
): DevChargePaymentState {
  if (charge.status === "CANCELLED") return "CANCELLED";
  if (charge.paid_amount >= charge.amount_due) return "PAID";
  if (charge.paid_amount > 0) return "PARTIALLY_PAID";
  return "UNPAID";
}

export interface DevChargePaymentHistoryItem {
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

export interface DevChargeDetails {
  id: string;
  label: string | null;
  status: string;
  amount: number;
  paidAmount: number;
  outstanding: number;
  paymentState: DevChargePaymentState;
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
  bmrPropertyId: string | null;
  property: {
    id: string;
    plotNumber: string;
  } | null;
  payments: DevChargePaymentHistoryItem[];
}