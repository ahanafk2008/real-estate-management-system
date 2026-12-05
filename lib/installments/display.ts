import type { InstallmentRow } from "@/lib/repositories/installment.repository";

/**
 * Presentational payment state derived from the authoritative ledger-maintained
 * columns (amount, paid_amount) and the record lifecycle status. This is the
 * single definition shared by the Installments table and the details action —
 * the record lifecycle status (ACTIVE/CANCELLED) is a separate concept and is
 * never presented as a payment state.
 *
 * Partial installment payment is supported (BUSINESS_RULES "Installments";
 * apply_allocation_plan caps each allocation at the installment's remaining
 * balance, and the obsolete all-or-nothing CHECK was dropped by migration
 * 00077). An installment that is partially funded therefore stays UNPAID while
 * it carries an outstanding remainder; the view
 * v_installments_with_payment_state (00050) derives the same state, so server
 * filters and this table never disagree.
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
    bmrNumber: string;
    installmentCount: number | null;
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
