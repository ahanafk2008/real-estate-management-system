import Link from "next/link";
import { notFound } from "next/navigation";
import { requireStaff } from "@/lib/server/auth";
import { isUuid } from "@/lib/server/validation";
import { getPayment, listPaymentAllocations, getPaymentRefundSummary } from "@/lib/repositories/payment.repository";
import { getSettlementAuditForPayment } from "@/lib/repositories/settlement.repository";
import { getLedger } from "@/lib/repositories/ledger.repository";
import { getCustomer } from "@/lib/repositories/customer.repository";
import { getInstallmentsByIds } from "@/lib/repositories/installment.repository";
import { getDevChargesByIds } from "@/lib/repositories/devCharge.repository";
import { getBmrPropertiesByIds, getBmr } from "@/lib/repositories/bmr.repository";
import { getPropertiesByIds } from "@/lib/repositories/property.repository";
import { listRefunds } from "@/lib/repositories/refund.repository";
import { getProfilesByIds } from "@/lib/repositories/profile.repository";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardHeader } from "@/components/ui/card";
import { Money } from "@/components/ui/money";
import { StatusPill } from "@/components/ui/status-pill";
import { EmptyState } from "@/components/ui/feedback";
import { formatDate, titleCase } from "@/utils/format";
import { loadRecordActivity } from "@/lib/activity-loader";
import { ActivityTimeline } from "@/components/activity/activity-timeline";
import { PaymentActions } from "@/components/payment/actions";
import { derivePaymentState, type PaymentDerivedState } from "@/lib/payments/payment-state";

export const dynamic = "force-dynamic";

export default async function PaymentDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { profile } = await requireStaff();
  const isAdmin = profile.role === "ADMIN";
  const { id } = await params;
  // Malformed ids would otherwise reach PostgREST as invalid UUID syntax
  // ("invalid input syntax for type uuid") and surface the generic error
  // boundary; resolve through the standard 404 path instead.
  if (!isUuid(id)) notFound();

  const [payment, allocations, refundSummary, refundsResult] = await Promise.all([
    getPayment(id),
    listPaymentAllocations(id),
    getPaymentRefundSummary(id),
    listRefunds({ paymentId: id, pageSize: 100 }),
  ]);
  if (!payment) notFound();

  // Cross-link: only shown when this payment is provably the settlement
  // payment of its BMR (same-transaction settlement-completion audit row).
  const settlementAudit = await getSettlementAuditForPayment(payment);
  const refunds = refundsResult.rows;

  const [bmr, ledger] = await Promise.all([getBmr(payment.bmr_id), getLedger(payment.bmr_id)]);
  const customer = ledger ? await getCustomer(ledger.customer_id) : null;
  const [recorder] = await getProfilesByIds([payment.recorded_by]);

  const installmentIds = allocations.map((a) => a.installment_id).filter(Boolean) as string[];
  const devChargeIds = allocations.map((a) => a.development_charge_id).filter(Boolean) as string[];
  const bmrPropertyIds = allocations.map((a) => a.bmr_property_id).filter(Boolean) as string[];

  const [installments, devCharges, bmrProps] = await Promise.all([
    getInstallmentsByIds(installmentIds),
    getDevChargesByIds(devChargeIds),
    getBmrPropertiesByIds(bmrPropertyIds),
  ]);
  const properties = await getPropertiesByIds(bmrProps.map((p) => p.property_id));
  const propertyMap = new Map(properties.map((p) => [p.id, p]));
  const instMap = new Map(installments.map((i) => [i.id, i]));
  const devMap = new Map(devCharges.map((d) => [d.id, d]));
  const propLinkMap = new Map(bmrProps.map((b) => [b.id, b]));

  function allocationLabel(a: (typeof allocations)[number]): string {
    if (a.allocation_type === "INSTALLMENT") {
      const inst = instMap.get(a.installment_id ?? "");
      return `Installment ${inst?.installment_no ?? "—"}`;
    }
    if (a.allocation_type === "DEV_CHARGE") {
      const dc = devMap.get(a.development_charge_id ?? "");
      return dc?.label ?? "Development charge";
    }
    const bp = propLinkMap.get(a.bmr_property_id ?? "");
    const prop = propertyMap.get(bp?.property_id ?? "");
    return `Booking money — Plot ${prop?.plot_number ?? "—"}`;
  }

  // Derived presentation: an ACTIVE payment whose BMR is no longer ACTIVE is a
  // valid, received payment that is nonetheless locked (the DB rejects every
  // financial mutation once the BMR is COMPLETED/CANCELLED — migration 00042).
  // Surface that pair of facts explicitly instead of letting "Active" imply
  // that the payment is still editable.
  const derivedState = derivePaymentState(payment.status, bmr?.status ?? null);

  const details: [string, React.ReactNode][] = [
    ["Receipt", payment.receipt_number ?? "—"],
    ["BMR", ledger ? <Link key="b" href={`/bmrs/${payment.bmr_id}`} className="text-foreground hover:underline">BMR {ledger.bmr_number}</Link> : "—"],
    ["BMR status", bmr ? <StatusPill key="bs" status={bmr.status} /> : "—"],
    ["Customer", customer?.full_name ?? "—"],
    ["Amount", <Money key="a" value={payment.amount} />],
    ["Net received", <Money key="n" value={refundSummary?.net_received ?? payment.amount} />],
    ["Date", formatDate(payment.payment_date)],
    ["Method", titleCase(payment.method)],
    ["Status", <StatusPill key="s" status={payment.status} />],
    ...(derivedState.key === "FINALIZED"
      ? ([["State", <FinalizedStateCell key="f" derived={derivedState} />]] satisfies [string, React.ReactNode][])
      : []),
    ["Recorded by", recorder?.full_name ?? "—"],
    ["Notes", payment.notes ?? "—"],
  ];

  if (settlementAudit) {
    details.push([
      "Settlement",
      <Link key="settlement" href={`/financial/settlements/${payment.id}`} className="font-medium text-accent hover:underline">
        View Settlement
      </Link>,
    ]);
  }

  if (payment.method === "CHEQUE") {
    details.push(["Cheque number", payment.cheque_number ?? "—"]);
    details.push(["Bank", payment.bank_name ?? "—"]);
    details.push(["Cheque date", payment.cheque_date ? formatDate(payment.cheque_date) : "—"]);
  }
  if (payment.method === "MOBILE_BANKING") {
    details.push(["Provider", payment.mobile_banking_provider ?? "—"]);
    details.push(["Transaction reference", payment.transaction_reference ?? "—"]);
  }
  if (payment.status === "BOUNCED") {
    details.push(["Bounced at", formatDate(payment.bounced_at)]);
    details.push(["Bounce reason", payment.bounce_reason ?? "—"]);
  }

  // Activity: the payment's own events plus its refunds and its BMR's history
  // (00071 record_activity), with human actor names resolved by the shared
  // loader. Company-safe under RLS.
  const activityEntries = await loadRecordActivity("payments", payment.id, 100);

  return (
    <div className="space-y-5">
      <PageHeader
        title={payment.receipt_number ?? "Payment"}
        subtitle={`BMR ${ledger?.bmr_number ?? "—"} · ${customer?.full_name ?? "—"} · ${formatDate(payment.payment_date)}`}
        backHref="/financial/payments"
        // The five detail actions (Receipt / Edit / Bounce / Refund / Cancel)
        // measure ~533px at max-content, wider than a 320px content column.
        // PageHeader keeps `shrink-0` on the cluster, so without its own row
        // the buttons push the document into horizontal scroll. Giving the
        // cluster its own full-width row on small screens lets the inner
        // flex-wrap engage, and `min-w-0` lets it shrink below max-content;
        // `sm:w-auto` restores the original single-row header from 640px up
        // (same per-instance pattern as the refund detail page).
        actionsClassName="w-full min-w-0 sm:w-auto"
        actions={
          <PaymentActions
            payment={payment}
            isAdmin={isAdmin}
            bmrStatus={bmr?.status ?? null}
            isSettlement={settlementAudit !== null}
          />
        }
      />

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        <Card>
          <CardHeader title="Payment details" />
          <dl className="divide-y divide-edge">
            {details.map(([label, value]) => (
              <div key={label} className="flex items-start justify-between gap-3 px-4 py-2.5 text-sm">
                <dt className="shrink-0 text-muted">{label}</dt>
                {/* min-w-0 lets the value shrink below its max-content width so
                    long receipt / customer / reference / notes values wrap
                    instead of pushing the document into horizontal scroll;
                    break-words handles the 80-char unbroken-token probe. */}
                <dd className="min-w-0 break-words text-right font-medium text-foreground">{value}</dd>
              </div>
            ))}
          </dl>
        </Card>

        <div className="space-y-5 lg:col-span-2">
          <Card>
            <CardHeader title="Allocation breakdown" description="How this payment was applied" />
            {allocations.length === 0 ? (
              <EmptyState title="No allocations" />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-edge bg-surface-muted text-left text-xs uppercase tracking-wide text-muted">
                      <th className="px-3 py-2">Target</th>
                      <th className="px-3 py-2">Type</th>
                      <th className="px-3 py-2 text-right">Amount</th>
                      <th className="px-3 py-2">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-edge">
                    {allocations.map((a) => (
                      <tr key={a.id}>
                        <td className="px-3 py-2.5 font-medium text-foreground">{allocationLabel(a)}</td>
                        <td className="px-3 py-2.5 text-muted">{titleCase(a.allocation_type)}</td>
                        <td className="px-3 py-2.5 text-right font-medium tabular-nums text-foreground">
                          <Money value={a.amount} />
                        </td>
<td className="px-3 py-2.5">
                            <StatusPill status={a.status} />
                          </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          {refunds.length > 0 ? (
            <Card>
              <CardHeader title={`Refunds (${refunds.length})`} />
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-edge bg-surface-muted text-left text-xs uppercase tracking-wide text-muted">
                      <th className="px-3 py-2">Date</th>
                      <th className="px-3 py-2 text-right">Amount</th>
                      <th className="px-3 py-2">Method</th>
                      <th className="px-3 py-2 max-md:hidden">Reason</th>
                      <th className="px-3 py-2">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-edge">
                    {refunds.map((r) => (
                      <tr key={r.id}>
                        <td className="px-3 py-2.5 text-muted">{formatDate(r.refund_date)}</td>
                        <td className="px-3 py-2.5 text-right font-medium tabular-nums text-danger">
                          <Money value={r.amount} />
                        </td>
                        <td className="px-3 py-2.5 text-muted">{titleCase(r.method)}</td>
                        <td className="max-w-xs truncate px-3 py-2.5 text-muted max-md:hidden">{r.reason}</td>
<td className="px-3 py-2.5">
                            <StatusPill status={r.status} />
                          </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          ) : null}
        </div>
      </div>

      <ActivityTimeline
        entries={activityEntries}
        title="Activity"
        description="Every recorded action on this payment and its refunds"
      />
    </div>
  );
}

/**
 * Derived "State" cell for an ACTIVE payment on a COMPLETED/CANCELLED BMR.
 * Explicitly communicates both facts at once:
 *   1. the payment remains a valid Active record (money received), and
 *   2. it is Finalized — the BMR is closed, so editing/refunds are locked.
 * The same business rule is enforced in the database (migration 00042); this
 * is presentation only and never changes `payments.status`.
 */
function FinalizedStateCell({ derived }: { derived: PaymentDerivedState }) {
  return (
    <div className="flex flex-col items-end gap-1">
      <StatusPill status={derived.key} label={derived.label} tone="neutral" />
      <span className="max-w-[220px] text-right text-[11px] font-normal leading-snug text-muted">
        {derived.reason}
      </span>
    </div>
  );
}
