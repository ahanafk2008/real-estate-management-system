import type { InstallmentRow } from "@/lib/repositories/installment.repository";

/**
 * Presentational payment state derived from the authoritative ledger-maintained
 * columns (amount, paid_amount) and the record lifecycle status. This is the
 * single definition shared by the Installments table and the details action —
 * the record lifecycle status (ACTIVE/CANCELLED) is a separate concept and is
 * never presented as a payment state.
 *
 * Partial installment payment is not supported by REMS business rules —
 * paid_amount is constrained to either 0 or the full installment amount.
 * Therefore PARTIALLY_PAID is not a valid installment state.
 */
export type InstallmentPaymentState = "CANCELLED" | "PAID" | "UNPAID";

export function installmentPaymentState(
  installment: Pick<InstallmentRow, "status" | "amount" | "paid_amount">
): InstallmentPaymentState {
  if (installment.status === "CANCELLED") return "CANCELLED";
  if (installment.paid_amount >= installment.amount) return "PAID";
  return "UNPAID";
}

export interface InstallmentPaymentHistoryItem {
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

export interface InstallmentDetails {
  id: string;
  installmentNo: number;
  status: string;
  amount: number;
  paidAmount: number;
  outstanding: number;
  paymentState: InstallmentPaymentState;
  createdAt: string;
  bmr: {
    id: string;
    bmrNumber: number;
    installmentCount: number;
    generatedAt: string;
  } | null;
  customerId: string | null;
  customerName: string | null;
  projectId: string | null;
  projectName: string | null;
  payments: InstallmentPaymentHistoryItem[];
}

export type InstallmentDisplayState = "CANCELLED" | "PAID" | "UNPAID";

export interface InstallmentDisplayRow {
  id: string;
  installment_no: number;
  amount: number;
  paid_amount: number;
  remaining: number;
  dueDate: string;
  displayState: InstallmentDisplayState;
}

export function toInstallmentDisplayRows(rows: InstallmentRow[]): InstallmentDisplayRow[] {
  return rows.map((r) => ({
    id: r.id,
    installment_no: r.installment_no,
    amount: r.amount,
    paid_amount: r.paid_amount,
    remaining: r.amount - r.paid_amount,
    dueDate: "—",
    displayState: installmentPaymentState(r),
  }));
}
