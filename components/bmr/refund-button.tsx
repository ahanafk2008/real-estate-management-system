"use client";

import { useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { CenteredDialog } from "@/components/ui/dialog";
import { Icon } from "@/components/layout/icons";
import { EmptyState } from "@/components/ui/feedback";
import { formatTaka, formatDate } from "@/utils/format";

export interface BmrRefundablePayment {
  id: string;
  receiptNumber: string | null;
  amount: number;
  paymentDate: string;
}

/**
 * ADMIN-only BMR-level refund entry point. Opens a payment-selection dialog
 * listing this BMR's ACTIVE payments that still hold refundable ACTIVE
 * allocations (computed server-side with the same source of truth the refund
 * wizard uses: payment_allocations.status = ACTIVE). Selecting a payment
 * continues into the existing refund wizard — no refund logic lives here.
 */
export function BmrRefundButton({
  payments,
  label = "Refund",
}: {
  payments: BmrRefundablePayment[];
  /** Entry-point label; the header uses the default, tabs may pass e.g. "New Refund". */
  label?: string;
}) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button size="sm" variant="ghost" className="gap-1.5" onClick={() => setOpen(true)}>
        <Icon name="refund" className="h-3.5 w-3.5" />
        {label}
      </Button>
      <CenteredDialog
        open={open}
        onClose={() => setOpen(false)}
        title="Refund a payment"
        maxWidth="max-w-xl"
      >
        {payments.length === 0 ? (
          <EmptyState
            title="No refundable payments"
            description="Refunds are tied to ACTIVE payment allocations. This BMR has no payments with refundable allocations — cancelled, bounced, and fully refunded payments are not eligible."
          />
        ) : (
          <div className="space-y-3">
            <p className="text-[12.5px] text-muted">
              Select the payment to refund. Refunds cover whole ACTIVE allocations.
            </p>
            <ul className="divide-y divide-edge rounded-md border border-edge">
              {payments.map((p) => (
                <li key={p.id}>
                  <Link
                    href={`/financial/refunds/new?payment=${p.id}`}
                    onClick={() => setOpen(false)}
                    className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left text-sm hover:bg-surface-muted"
                  >
                    <span className="font-mono text-[12.5px] font-semibold text-foreground">
                      {p.receiptNumber ?? "Payment"}
                    </span>
                    <span className="flex items-center gap-3">
                      <span className="hidden text-[11.5px] text-muted sm:inline">
                        {formatDate(p.paymentDate)}
                      </span>
                      <span className="text-xs text-muted">{formatTaka(p.amount)}</span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        )}
      </CenteredDialog>
    </>
  );
}