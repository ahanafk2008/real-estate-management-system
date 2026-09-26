"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { CenteredDialog } from "@/components/ui/dialog";
import { ErrorState, LoadingState } from "@/components/ui/feedback";
import { Money, KvRow } from "@/components/ui/money";
import { MethodTag, StatusPill } from "@/components/ui/status-pill";
import { formatDate, formatDateTime } from "@/utils/format";
import { getRefundDetailsAction } from "@/app/actions/refund";
import type { RefundDetails } from "@/lib/refunds/display";

export interface RefundDialogTarget {
  id: string;
  refundDate: string;
  amount: number;
}

function SummaryStat({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <p className="font-mono text-[10.5px] uppercase tracking-[1.3px] text-subtle">{label}</p>
      <p className="mt-1 text-[15px] font-semibold">{children}</p>
    </div>
  );
}

export function RefundDetailsDialog({
  refund,
  onClose,
}: {
  refund: RefundDialogTarget | null;
  onClose: () => void;
}) {
  const [loaded, setLoaded] = useState<{
    id: string;
    details?: RefundDetails;
    error?: string;
  } | null>(null);
  const [retryToken, setRetryToken] = useState(0);

  const refundId = refund?.id ?? null;

  useEffect(() => {
    if (!refundId) return;
    let cancelled = false;
    getRefundDetailsAction({ refundId })
      .then((result) => {
        if (cancelled) return;
        if (result.ok) {
          setLoaded({ id: refundId, details: result.data.details });
        } else {
          setLoaded({ id: refundId, error: result.error.message });
        }
      })
      .catch(() => {
        if (!cancelled) setLoaded({ id: refundId, error: "Could not load refund details." });
      });
    return () => {
      cancelled = true;
    };
  }, [refundId, retryToken]);

  const open = refund !== null;
  const details = loaded?.id === refundId ? (loaded.details ?? null) : null;
  const error = loaded?.id === refundId ? (loaded.error ?? null) : null;
  const loading = open && !details && !error;

  return (
    <CenteredDialog
      open={open}
      onClose={onClose}
      maxWidth="max-w-lg"
      title={
        <>
          Refund Details
          <span className="ml-2 font-sans text-xs font-normal text-muted">
            {refund ? formatDate(refund.refundDate) : ""}
          </span>
        </>
      }
      footer={
        refund ? (
          <Link
            href={`/financial/refunds/${refund.id}`}
            className="text-[13px] font-medium text-accent hover:underline"
          >
            Open full details
          </Link>
        ) : null
      }
    >
      {loading ? (
        <LoadingState label="Loading refund…" />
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
        <RefundDetailsBody details={details} />
      ) : null}
    </CenteredDialog>
  );
}

function RefundDetailsBody({ details }: { details: RefundDetails }) {
  return (
    <div className="space-y-5">
      <section className="rounded-lg border border-edge bg-surface-muted p-4">
        <div className="flex flex-wrap items-center gap-2">
          <StatusPill status={details.status} />
          <MethodTag method={details.method} />
        </div>
        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <SummaryStat label="Refund amount">
            <Money value={details.amount} />
          </SummaryStat>
          <SummaryStat label="Refund date">{formatDate(details.refundDate)}</SummaryStat>
        </div>
      </section>

      <section>
        <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">Context</p>
        <div className="rounded-lg border border-edge px-4 py-1">
          <KvRow
            label="Payment refunded"
            value={
              details.payment ? (
                <Link href={`/financial/payments/${details.payment.id}`} className="text-accent hover:underline">
                  {details.payment.receiptNumber ?? "Payment"}
                </Link>
              ) : (
                "—"
              )
            }
            hint={
              details.payment
                ? `${formatDate(details.payment.paymentDate)} · payment ${details.payment.status.toLowerCase()}`
                : undefined
            }
          />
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
          <KvRow
            label="Customer"
            value={
              details.customerId ? (
                <Link href={`/customers/${details.customerId}`} className="text-accent hover:underline">
                  {details.customerName ?? "—"}
                </Link>
              ) : (
                (details.customerName ?? "—")
              )
            }
          />
        </div>
      </section>

      <section>
        <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">Refund details</p>
        <div className="rounded-lg border border-edge px-4 py-1">
          {details.method === "CHEQUE" ? (
            <>
              <KvRow label="Cheque number" value={details.chequeNumber ?? "—"} />
              <KvRow label="Cheque date" value={details.chequeDate ? formatDate(details.chequeDate) : "—"} />
              <KvRow label="Bank" value={details.bankName ?? "—"} />
            </>
          ) : null}
          {details.method === "MOBILE_BANKING" ? (
            <>
              <KvRow label="Provider" value={details.mobileBankingProvider ?? "—"} />
              <KvRow label="Transaction reference" value={details.transactionReference ?? "—"} />
            </>
          ) : null}
          <KvRow label="Reason" value={<span className="max-w-[260px] text-right">{details.reason}</span>} />
          <KvRow label="Approved by" value={details.approvedByName ?? "—"} />
          <KvRow label="Recorded by" value={details.recordedByName ?? "—"} />
          <KvRow label="Recorded" value={formatDateTime(details.createdAt)} />
          <KvRow label="Last updated" value={formatDateTime(details.updatedAt)} />
          {details.cancelledAt ? (
            <KvRow label="Cancelled" value={formatDateTime(details.cancelledAt)} />
          ) : null}
        </div>
      </section>

      <section>
        <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">Allocations reversed</p>
        {details.status === "CANCELLED" ? (
          <p className="mb-2 text-[12px] text-muted">
            Kept as history — this refund was cancelled, so every line is reversed.
          </p>
        ) : null}
        {details.allocations.length === 0 ? (
          <p className="rounded-lg border border-dashed border-edge px-4 py-6 text-center text-[12.5px] text-muted">
            No allocation lines recorded for this refund.
          </p>
        ) : (
          <ul className="divide-y divide-edge rounded-lg border border-edge">
            {details.allocations.map((item) => (
              <li key={item.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-4 py-3">
                <div className="min-w-0">
                  <p className="text-[13px] font-medium text-foreground">{item.label}</p>
                  {item.status !== "ACTIVE" ? (
                    <p className="mt-0.5">
                      <StatusPill status={item.status} />
                    </p>
                  ) : null}
                </div>
                <Money value={item.amount} />
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
