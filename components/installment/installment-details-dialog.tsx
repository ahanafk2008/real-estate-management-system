"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { CenteredDialog } from "@/components/ui/dialog";
import { ErrorState, LoadingState } from "@/components/ui/feedback";
import { Money, KvRow } from "@/components/ui/money";
import { MethodTag, StatusPill } from "@/components/ui/status-pill";
import { formatDate, formatDateTime } from "@/utils/format";
import { getInstallmentDetailsAction } from "@/app/actions/installment";
import { RecordPaymentSheet } from "@/components/bmr/record-payment-sheet";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/layout/icons";
import type { InstallmentDetails } from "@/lib/installments/display";

export interface InstallmentDialogTarget {
  id: string;
  installmentNo: number;
  bmrNumber: string | null;
}

const PAYMENT_STATE_PILL: Record<
  InstallmentDetails["paymentState"],
  { label: string; tone: "completed" | "pending" | "cancelled" }
> = {
  CANCELLED: { label: "Cancelled", tone: "cancelled" },
  PAID: { label: "Paid", tone: "completed" },
  UNPAID: { label: "Unpaid", tone: "pending" },
};

function SummaryStat({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <p className="font-mono text-[10.5px] uppercase tracking-[1.3px] text-subtle">{label}</p>
      <p className="mt-1 text-[15px] font-semibold">{children}</p>
    </div>
  );
}

/* Free-text context row. Mirrors the shared KvRow visuals exactly, except the
   value cell may shrink and wrap: KvRow's shrink-0 value cell sizes to the
   longest unbroken token, so an 80-character customer/project token painted
   past the dialog panel (live 320px probe: 49px overlap, clipped by the
   panel). Only the free-text Customer/Project slots use this; system-
   formatted rows (BMR, Position, dates) keep KvRow byte-identically. */
function ContextRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 border-b border-edge-soft py-2.5 last:border-b-0">
      <div className="min-w-0">
        <p className="font-mono text-[10.5px] uppercase tracking-[1.3px] text-subtle">
          {label}
        </p>
      </div>
      <div className="min-w-0 flex-1 break-words text-right text-[14px] font-medium">{children}</div>
    </div>
  );
}

export function InstallmentDetailsDialog({
  installment,
  onClose,
}: {
  installment: InstallmentDialogTarget | null;
  onClose: () => void;
}) {
  const [loaded, setLoaded] = useState<{
    id: string;
    details?: InstallmentDetails;
    error?: string;
  } | null>(null);
  const [retryToken, setRetryToken] = useState(0);
  const [showPaymentSheet, setShowPaymentSheet] = useState(false);
  const [paymentSheetBmrId, setPaymentSheetBmrId] = useState<string | null>(null);
  const [paymentSheetOriginatingInstallmentId, setPaymentSheetOriginatingInstallmentId] = useState<string | null>(null);

  const installmentId = installment?.id ?? null;

  useEffect(() => {
    if (!installmentId) return;
    let cancelled = false;
    getInstallmentDetailsAction({ installmentId })
      .then((result) => {
        if (cancelled) return;
        if (result.ok) {
          setLoaded({ id: installmentId, details: result.data.details });
        } else {
          setLoaded({ id: installmentId, error: result.error.message });
        }
      })
      .catch(() => {
        if (!cancelled) setLoaded({ id: installmentId, error: "Could not load installment details." });
      });
    return () => {
      cancelled = true;
    };
  }, [installmentId, retryToken]);

  const open = installment !== null;
  // Loading is derived, not stored: any installment whose payload has not
  // arrived yet (or a fresh retry) renders the loading state immediately.
  const details = loaded?.id === installmentId ? (loaded.details ?? null) : null;
  const error = loaded?.id === installmentId ? (loaded.error ?? null) : null;
  const loading = open && !details && !error;

  // Batch 4W: recording a payment is a class-A normal operation — both STAFF
  // and ADMIN can reach it from the installment details dialog.
  const canRecordPayment =
    details?.status === "ACTIVE" &&
    details?.paymentState === "UNPAID" &&
    details?.bmr?.id != null;

  const handleRecordPayment = () => {
    if (details?.bmr?.id) {
      setPaymentSheetBmrId(details.bmr.id);
      setPaymentSheetOriginatingInstallmentId(details.id);
      setShowPaymentSheet(true);
      onClose();
    }
  };

  return (
    <>
      <CenteredDialog
        open={open}
        onClose={onClose}
        maxWidth="max-w-lg"
        title={
          <>
            Installment Details
            <span className="ml-2 font-sans text-xs font-normal text-muted">
              #{installment?.installmentNo ?? "—"}
              {installment?.bmrNumber != null ? ` · BMR ${installment.bmrNumber}` : ""}
            </span>
          </>
        }
      >
        {loading ? (
          <LoadingState label="Loading installment…" />
        ) : error ? (
          <ErrorState
            title="Could not load details"
            description={error}
            onRetry={() => {
              setLoaded(null);
              setRetryToken((t) => t + 1);
            }}
          />
        ) : details ? (
          <div className="space-y-5">
            <section className="rounded-lg border border-edge bg-surface-muted p-4">
              <div className="flex flex-wrap items-center gap-2">
                <StatusPill status={details.status} />
                <StatusPill
                  label={PAYMENT_STATE_PILL[details.paymentState].label}
                  tone={PAYMENT_STATE_PILL[details.paymentState].tone}
                />
              </div>
              <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-3">
                <SummaryStat label="Amount">
                  <Money value={details.amount} />
                </SummaryStat>
                <SummaryStat label="Paid">
                  <Money value={details.paidAmount} tone="positive" />
                </SummaryStat>
                <SummaryStat label="Outstanding">
                  <Money value={details.outstanding} tone={details.outstanding > 0 ? "brick" : "positive"} />
                </SummaryStat>
              </div>
            </section>

            <section>
              <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">Context</p>
              <div className="rounded-lg border border-edge px-4 py-1">
                <KvRow
                  label="BMR"
                  value={
                    details.bmr ? (
                      <Link href={`/bmrs/${details.bmr.id}`} className="text-accent hover:underline">
                        BMR {details.bmr.bmrNumber}
                      </Link>
                    ) : (
                      "—"
                    )
                  }
                />
                <ContextRow label="Customer">
                  {details.customerId ? (
                    <Link href={`/customers/${details.customerId}`} className="text-accent hover:underline">
                      {details.customerName ?? "—"}
                    </Link>
                  ) : (
                    (details.customerName ?? "—")
                  )}
                </ContextRow>
                <ContextRow label="Project">
                  {details.projectId ? (
                    <Link href={`/projects/${details.projectId}`} className="text-accent hover:underline">
                      {details.projectName ?? "—"}
                    </Link>
                  ) : (
                    (details.projectName ?? "—")
                  )}
                </ContextRow>
                <KvRow
                  label="Position"
                  value={
                    details.bmr
                      ? `#${details.installmentNo} of ${details.bmr.installmentCount}`
                      : `#${details.installmentNo}`
                  }
                />
                <KvRow label="Recorded" value={formatDateTime(details.createdAt)} />
                {details.bmr ? (
                  <KvRow label="Schedule generated" value={formatDateTime(details.bmr.generatedAt)} />
                ) : null}
              </div>
            </section>

            <section>
              <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">Payment history</p>
              {details.payments.length === 0 ? (
                <p className="rounded-lg border border-dashed border-edge px-4 py-6 text-center text-[12.5px] text-muted">
                  No payments allocated to this installment.
                </p>
              ) : (
                <ul className="divide-y divide-edge rounded-lg border border-edge">
                  {details.payments.map((item) => (
                    <li
                      key={item.id}
                      className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-4 py-3"
                    >
                      <div className="min-w-0">
                        <p className="text-[13px] font-medium text-foreground">
                          {item.payment ? (
                            <Link href={`/financial/payments/${item.payment.id}`} className="hover:underline">
                              {item.payment.reference ?? "Payment"}
                            </Link>
                          ) : (
                            "Allocation"
                          )}
                        </p>
                        <p className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-muted">
                          <span>
                            {item.payment
                              ? formatDate(item.payment.paymentDate)
                              : formatDateTime(item.createdAt)}
                          </span>
                          {item.payment ? <MethodTag method={item.payment.method} /> : null}
                          {item.status !== "ACTIVE" ? <StatusPill status={item.status} /> : null}
                        </p>
                      </div>
                      <Money value={item.amount} />
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {canRecordPayment && (
              <div className="border-t border-edge pt-4">
                <Button
                  size="sm"
                  variant="primary"
                  className="min-h-11 w-full gap-1.5 sm:min-h-0"
                  onClick={handleRecordPayment}
                >
                  <Icon name="plus" className="h-3.5 w-3.5" />
                  Record Payment
                </Button>
              </div>
            )}
          </div>
        ) : null}
      </CenteredDialog>
      {showPaymentSheet && paymentSheetBmrId && (
        <RecordPaymentSheet
          open={showPaymentSheet}
          onClose={() => {
            setShowPaymentSheet(false);
            setPaymentSheetOriginatingInstallmentId(null);
          }}
          bmrId={paymentSheetBmrId}
          originatingInstallmentId={paymentSheetOriginatingInstallmentId ?? undefined}
        />
      )}
    </>
  );
}
