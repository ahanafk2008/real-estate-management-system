import type { PaymentMethod, PaymentStatus } from "@/lib/supabase/types";

/**
 * Read-only refund detail payload rendered by the refund details dialog.
 * Every field is a server-derived authoritative value; the client only
 * renders what the database already stores.
 */
export interface RefundAllocationLine {
  id: string;
  label: string;
  amount: number;
  status: string;
}

export interface RefundDetails {
  id: string;
  status: "ACTIVE" | "CANCELLED";
  amount: number;
  refundDate: string;
  method: PaymentMethod;
  chequeNumber: string | null;
  chequeDate: string | null;
  bankName: string | null;
  mobileBankingProvider: string | null;
  transactionReference: string | null;
  reason: string;
  createdAt: string;
  updatedAt: string;
  cancelledAt: string | null;
  approvedByName: string | null;
  recordedByName: string | null;
  payment: {
    id: string;
    receiptNumber: string | null;
    method: PaymentMethod;
    paymentDate: string;
    status: PaymentStatus;
  } | null;
  bmr: { id: string; bmrNumber: string } | null;
  customerId: string | null;
  customerName: string | null;
  allocations: RefundAllocationLine[];
}
