"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { CenteredDialog } from "@/components/ui/dialog";
import { ErrorState, LoadingState } from "@/components/ui/feedback";
import { Money, KvRow } from "@/components/ui/money";
import { MethodTag, StatusPill } from "@/components/ui/status-pill";
import { formatDate, formatDateTime, titleCase } from "@/utils/format";
import { getRegistrationChargeDetailsAction } from "@/app/actions/registration-charge";
import type { RegistrationChargeDetails } from "@/lib/registrations/display";

export interface RegistrationChargeDialogTarget {
  id: string;
  chargeTypeLabel: string;
  description: string | null;
  bmrNumber: number | null;
}

const PAYMENT_STATE_PILL: Record<
  RegistrationChargeDetails["paymentState"],
  { label: string; tone: "completed" | "pending" | "cancelled" }
> = {
  CANCELLED: { label: "Voided", tone: "cancelled" },
  PAID: { label: "Paid", tone: "completed" },
  PARTIALLY_PAID: { label: "Partially paid", tone: "pending" },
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

export function RegistrationChargeDetailsDialog({
  charge,
  onClose,
}: {
  charge: RegistrationChargeDialogTarget | null;
  onClose: () => void;
}) {
  const [loaded, setLoaded] = useState<{
    id: string;
    details?: RegistrationChargeDetails;
    error?: string;
  } | null>(null);
  const [retryToken, setRetryToken] = useState(0);

  const chargeId = charge?.id ?? null;

  useEffect(() => {
    if (!chargeId) return;
    let cancelled = false;
    getRegistrationChargeDetailsAction({ registrationChargeId: chargeId })
      .then((result) => {
        if (cancelled) return;
        if (result.ok) {
          setLoaded({ id: chargeId, details: result.data.details });
        } else {
          setLoaded({ id: chargeId, error: result.error.message });
        }
      })
      .catch(() => {
        if (!cancelled) setLoaded({ id: chargeId, error: "Could not load registration charge details." });
      });
    return () => {
      cancelled = true;
    };
  }, [chargeId, retryToken]);

  const open = charge !== null;
  const details = loaded?.id === chargeId ? (loaded.details ?? null) : null;
  const error = loaded?.id === chargeId ? (loaded.error ?? null) : null;
  const loading = open && !details && !error;

  const chargeLabel = charge?.chargeTypeLabel ?? "Registration charge";

  return (
    <CenteredDialog
      open={open}
      onClose={onClose}
      maxWidth="max-w-lg"
      title={
        <>
          Registration Charge Details
          <span className="ml-2 font-sans text-xs font-normal text-muted">
            {chargeLabel}
            {charge?.bmrNumber != null ? ` · BMR ${charge.bmrNumber}` : ""}
          </span>
        </>
      }
    >
      {loading ? (
        <LoadingState label="Loading registration charge…" />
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
              <SummaryStat label="Payable">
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
              <KvRow
                label="Project"
                value={
                  details.projectId ? (
                    <Link href={`/projects/${details.projectId}`} className="text-accent hover:underline">
                      {details.projectName ?? "—"}
                    </Link>
                  ) : (
                    (details.projectName ?? "—")
                  )
                }
              />
            </div>
          </section>

          <section>
            <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">Charge details</p>
            <div className="rounded-lg border border-edge px-4 py-1">
              <KvRow label="Charge type" value={details.chargeTypeLabel} />
              <KvRow label="Description" value={details.description ?? "—"} />
              <KvRow label="Due date" value={details.dueDate ? formatDate(details.dueDate) : "—"} />
              <KvRow label="Recorded" value={formatDateTime(details.createdAt)} />
              <KvRow label="Last updated" value={formatDateTime(details.updatedAt)} />
            </div>
          </section>

          <section>
            <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">Payment history</p>
            {details.payments.length === 0 ? (
              <p className="rounded-lg border border-dashed border-edge px-4 py-6 text-center text-[12.5px] text-muted">
                No payments allocated to this charge.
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

          {details.history ? (
            <section>
              <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">Audit history</p>
              {details.history.length === 0 ? (
                <p className="rounded-lg border border-dashed border-edge px-4 py-6 text-center text-[12.5px] text-muted">
                  No recorded changes yet.
                </p>
              ) : (
                <ol className="divide-y divide-edge rounded-lg border border-edge px-4">
                  {details.history.map((h) => (
                    <li key={h.id} className="py-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-[13px] font-medium text-foreground">{titleCase(h.action)}</p>
                        <p className="font-mono text-[10.5px] text-subtle">{formatDateTime(h.createdAt)}</p>
                      </div>
                      {h.summary ? <p className="mt-0.5 text-[12.5px] text-muted">{h.summary}</p> : null}
                    </li>
                  ))}
                </ol>
              )}
            </section>
          ) : null}
        </div>
      ) : null}
    </CenteredDialog>
  );
}
