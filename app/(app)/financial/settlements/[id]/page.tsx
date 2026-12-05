import Link from "next/link";
import { notFound } from "next/navigation";
import { requireStaff } from "@/lib/server/auth";
import { getPayment, listPaymentAllocations, getPaymentRefundSummary } from "@/lib/repositories/payment.repository";
import { getSettlementAuditForPayment } from "@/lib/repositories/settlement.repository";
import { getLedger } from "@/lib/repositories/ledger.repository";
import { getCustomer } from "@/lib/repositories/customer.repository";
import { getProject } from "@/lib/repositories/project.repository";
import { getInstallmentsByIds } from "@/lib/repositories/installment.repository";
import { getDevChargesByIds } from "@/lib/repositories/devCharge.repository";
import { getRegistrationChargesByIds } from "@/lib/repositories/registrationCharge.repository";
import { getBmrPropertiesByIds } from "@/lib/repositories/bmr.repository";
import { getPropertiesByIds } from "@/lib/repositories/property.repository";
import { listRefunds } from "@/lib/repositories/refund.repository";
import { listAuditLogs } from "@/lib/repositories/audit.repository";
import { getProfilesByIds } from "@/lib/repositories/profile.repository";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardHeader } from "@/components/ui/card";
import { FinancialSummary, Money } from "@/components/ui/money";
import { StatusPill, MethodTag } from "@/components/ui/status-pill";
import { EmptyState } from "@/components/ui/feedback";
import { formatDate, formatDateTime, titleCase } from "@/utils/format";
import { registrationChargeTypeLabel } from "@/lib/registrations/display";
import { GenerateSettlementPdfButton } from "@/components/pdf/generate-pdf-button";
import { cn } from "@/utils/format";

export const dynamic = "force-dynamic";

/**
 * Human names for the four DB allocation types a settlement payment can carry.
 * The keys are the existing payment_allocations.allocation_type values.
 */
const ALLOCATION_TYPE_LABEL: Record<string, string> = {
  BOOKING: "Booking money",
  INSTALLMENT: "Installment",
  DEV_CHARGE: "Development charge",
  REG_CHARGE: "Registration charge",
};

/** Settlement state derived from payment + allocation statuses. */
type SettlementState = "active" | "cancelled";

function getSettlementState(
  payment: { status: string },
  allocations: { status: string }[]
): SettlementState {
  if (payment.status === "CANCELLED") return "cancelled";
  const hasReversed = allocations.some((a) => a.status === "REVERSED");
  if (hasReversed) return "cancelled";
  return "active";
}

export default async function SettlementDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { profile } = await requireStaff();
  const isAdmin = profile.role === "ADMIN";
  const { id } = await params;

  const payment = await getPayment(id);
  if (!payment) notFound();

  // The route id is the settlement payment id. It is only accepted when the
  // payment is provably the settlement payment of its BMR — i.e. a
  // settlement-completion audit row exists on the BMR with the same
  // transaction timestamp (see settlement.repository for the mechanism).
  const settlementAudit = await getSettlementAuditForPayment(payment);
  if (!settlementAudit) notFound();

  const ledger = await getLedger(payment.bmr_id);
  if (!ledger) notFound();

  const [allocations, refundSummary, refundsResult, customer, project] = await Promise.all([
    listPaymentAllocations(payment.id),
    getPaymentRefundSummary(payment.id),
    listRefunds({ paymentId: payment.id, pageSize: 100 }),
    getCustomer(ledger.customer_id),
    getProject(ledger.project_id),
  ]);
  const refundsList = refundsResult.rows;

  const installmentIds = allocations.map((a) => a.installment_id).filter(Boolean) as string[];
  const devChargeIds = allocations.map((a) => a.development_charge_id).filter(Boolean) as string[];
  const regChargeIds = allocations.map((a) => a.registration_charge_id).filter(Boolean) as string[];
  const bmrPropertyIds = allocations.map((a) => a.bmr_property_id).filter(Boolean) as string[];

  const [installments, devCharges, regCharges, bmrProps] = await Promise.all([
    getInstallmentsByIds(installmentIds),
    getDevChargesByIds(devChargeIds),
    getRegistrationChargesByIds(regChargeIds),
    getBmrPropertiesByIds(bmrPropertyIds),
  ]);
  const properties = await getPropertiesByIds(bmrProps.map((p) => p.property_id));
  const propertyMap = new Map(properties.map((p) => [p.id, p]));
  const instMap = new Map(installments.map((i) => [i.id, i]));
  const devMap = new Map(devCharges.map((d) => [d.id, d]));
  const regMap = new Map(regCharges.map((r) => [r.id, r]));
  const propLinkMap = new Map(bmrProps.map((b) => [b.id, b]));

  const profileIds = [payment.recorded_by, ...refundsList.flatMap((r) => [r.approved_by, r.recorded_by])];
  const auditLogs = isAdmin
    ? (
        await listAuditLogs({
          entityIds: [payment.bmr_id, payment.id, ...refundsList.map((r) => r.id)],
          pageSize: 200,
        })
      ).rows
    : [];
  const actorIds = auditLogs.map((l) => l.actor_id).filter(Boolean) as string[];
  const [profiles, actors] = await Promise.all([
    getProfilesByIds([...new Set(profileIds)]),
    isAdmin ? getProfilesByIds([...new Set(actorIds)]) : Promise.resolve([]),
  ]);
  const profileMap = new Map(profiles.map((p) => [p.id, p]));
  const actorMap = new Map(actors.map((p) => [p.id, p]));
  const recorder = profileMap.get(payment.recorded_by);

  const settlementState = getSettlementState(payment, allocations);
  const isCancelled = settlementState === "cancelled";

  function allocationTarget(a: (typeof allocations)[number]): string {
    if (a.allocation_type === "INSTALLMENT") {
      const inst = instMap.get(a.installment_id ?? "");
      return `Installment ${inst?.installment_no ?? "—"}`;
    }
    if (a.allocation_type === "DEV_CHARGE") {
      const dc = devMap.get(a.development_charge_id ?? "");
      return dc?.label ?? "Development charge";
    }
    if (a.allocation_type === "REG_CHARGE") {
      const rc = regMap.get(a.registration_charge_id ?? "");
      if (!rc) return "Registration charge";
      return rc.description
        ? `${registrationChargeTypeLabel(rc.charge_type)} — ${rc.description}`
        : registrationChargeTypeLabel(rc.charge_type);
    }
    const bp = propLinkMap.get(a.bmr_property_id ?? "");
    const prop = propertyMap.get(bp?.property_id ?? "");
    return `Booking money — Plot ${prop?.plot_number ?? "—"}`;
  }

  const details: [string, React.ReactNode][] = [
    ["BMR", <Link key="b" href={`/bmrs/${payment.bmr_id}`} className="text-foreground hover:underline">BMR {ledger.bmr_number}</Link>],
    ["Customer", customer?.full_name ?? "—"],
    ["Project", project?.name ?? "—"],
    ["Settlement payment", <Link key="sp" href={`/financial/payments/${payment.id}`} className="text-foreground hover:underline"><Money value={payment.amount} /></Link>],
    ["Net received", <Money key="n" value={refundSummary?.net_received ?? payment.amount} />],
    ["Settlement date", formatDate(payment.payment_date)],
    ["Method", <MethodTag key="m" method={payment.method} />],
    ["Payment status", <StatusPill key="ps" status={payment.status} />],
    ["Recorded by", recorder?.full_name ?? "—"],
    ["Notes", payment.notes ?? "—"],
  ];

  if (payment.method === "CHEQUE") {
    details.push(["Cheque number", payment.cheque_number ?? "—"]);
    details.push(["Bank", payment.bank_name ?? "—"]);
    details.push(["Cheque date", payment.cheque_date ? formatDate(payment.cheque_date) : "—"]);
  }
  if (payment.method === "MOBILE_BANKING") {
    details.push(["Provider", payment.mobile_banking_provider ?? "—"]);
    details.push(["Transaction reference", payment.transaction_reference ?? "—"]);
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title={isCancelled ? "Settlement (Cancelled)" : "Settlement"}
        subtitle={
          <>
            BMR {ledger.bmr_number} · {customer?.full_name ?? "—"} · {project?.name ?? "—"}
            {isCancelled && (
              <span className="ml-3 inline-flex items-center gap-1.5 rounded-full bg-rose-wash px-2.5 py-0.5 text-[11px] font-medium text-rose">
                <span className="h-1.5 w-1.5 rounded-full bg-rose" aria-hidden />
                Settlement cancelled — BMR reopened
              </span>
            )}
          </>
        }
        backHref="/financial/settlements"
        actionsClassName="self-center"
        actions={
          <>
            <StatusPill status={ledger.bmr_status} />
            <GenerateSettlementPdfButton settlementPaymentId={payment.id} />
            <Link
              href={`/bmrs/${ledger.bmr_id}`}
              className="inline-flex min-h-[44px] items-center text-sm font-medium text-foreground underline underline-offset-4 hover:text-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              View BMR
            </Link>
          </>
        }
      />

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        <div className="space-y-5">
          <Card>
            <CardHeader
              title={isCancelled ? "Settlement balance (at cancellation)" : "Settlement balance"}
              description={
                isCancelled
                  ? "Ledger state after settlement cancellation — allocations reversed, BMR reopened"
                  : "From the BMR ledger"
              }
            />
            <div className="px-4 py-3 sm:px-5">
              <FinancialSummary
                payable={ledger.total_payable}
                paid={ledger.total_paid}
                remaining={ledger.remaining}
                remainingLabel={isCancelled ? "Outstanding (reopened)" : "Remaining balance"}
              />
            </div>
          </Card>

          <Card>
            <CardHeader title="Settlement details" />
            <dl className="divide-y divide-edge">
              {details.map(([label, value]) => (
                <div key={label} className="flex items-start justify-between gap-3 px-4 py-2.5 text-sm">
                  <dt className="text-muted">{label}</dt>
                  <dd className="max-w-[180px] text-right font-medium text-foreground">{value}</dd>
                </div>
              ))}
              {isCancelled && (
                <div className="flex items-start justify-between gap-3 px-4 py-2.5 text-sm bg-rose-wash/50 rounded-md border border-rose-wash">
                  <dt className="text-muted">Settlement state</dt>
                  <dd className="max-w-[180px] text-right font-medium text-rose">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-1.5 w-1.5 rounded-full bg-rose" aria-hidden />
                      Cancelled
                    </span>
                  </dd>
                </div>
              )}
            </dl>
          </Card>
        </div>

        <div className="space-y-5 lg:col-span-2">
          <Card>
            <CardHeader
              title="Allocation breakdown"
              description={
                isCancelled
                  ? "Settlement allocations reversed — BMR reopened to ACTIVE, plots restored to BOOKED"
                  : "How the settlement payment was applied"
              }
            />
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
                      <tr key={a.id} className={cn(isCancelled && a.status === "REVERSED" && "bg-rose-wash/30")}>
                        <td className="px-3 py-2.5 font-medium text-foreground">{allocationTarget(a)}</td>
                        <td className="px-3 py-2.5 text-muted">
                          {ALLOCATION_TYPE_LABEL[a.allocation_type] ?? titleCase(a.allocation_type)}
                        </td>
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

          <Card>
            <CardHeader title={`Refunds (${refundsList.length})`} description="Refunds against the settlement payment" />
            {refundsList.length === 0 ? (
              <EmptyState
                title="No refunds"
                description="Nothing has been refunded from this settlement payment."
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-edge bg-surface-muted text-left text-xs uppercase tracking-wide text-muted">
                      <th className="px-3 py-2">Date</th>
                      <th className="px-3 py-2 text-right">Amount</th>
                      <th className="px-3 py-2">Method</th>
                      <th className="px-3 py-2 max-md:hidden">Approved by</th>
                      <th className="px-3 py-2">Status</th>
                      <th className="px-3 py-2" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-edge">
                    {refundsList.map((r) => (
                      <tr key={r.id}>
                        <td className="px-3 py-2.5 text-muted">{formatDate(r.refund_date)}</td>
                        <td className="px-3 py-2.5 text-right font-medium tabular-nums text-danger">
                          <Money value={r.amount} />
                        </td>
                        <td className="px-3 py-2.5">
                          <MethodTag method={r.method} />
                        </td>
                        <td className="px-3 py-2.5 text-muted max-md:hidden">
                          {profileMap.get(r.approved_by)?.full_name ?? "—"}
                        </td>
                        <td className="px-3 py-2.5">
                          <StatusPill status={r.status} />
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          <Link href={`/financial/refunds/${r.id}`} className="text-xs font-medium text-muted hover:text-foreground">
                            Open
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          {isAdmin ? (
            <Card>
              <CardHeader eyebrow="Audit" title="History" description={`${auditLogs.length} events for this settlement`} />
              {auditLogs.length === 0 ? (
                <EmptyState title="No audit events" />
              ) : (
                <ol className="px-4 py-4 sm:px-5">
                  {auditLogs.map((l, idx) => {
                    const actor = l.actor_id ? actorMap.get(l.actor_id)?.full_name ?? null : null;
                    const newStatus =
                      l.new_values && typeof l.new_values === "object" && !Array.isArray(l.new_values) && "status" in l.new_values
                        ? String((l.new_values as { status?: unknown }).status)
                        : null;
                    return (
                      <li key={l.id} className="relative flex gap-3 pb-4 last:pb-0">
                        {idx < auditLogs.length - 1 ? (
                          <span
                            aria-hidden
                            className="absolute left-[7px] top-3.5 h-[calc(100%-1.5rem)] w-px bg-edge-soft"
                          />
                        ) : null}
                        <span
                          aria-hidden
                          className="relative mt-1.5 h-3.5 w-3.5 shrink-0 rounded-full border-2 border-edge bg-surface"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="flex items-center gap-2 text-[13px] font-medium text-foreground">
                              {titleCase(l.action)}
                              {newStatus ? <StatusPill status={newStatus} withDot={false} /> : null}
                            </p>
                            <p className="font-mono text-[10.5px] text-subtle">{formatDateTime(l.created_at)}</p>
                          </div>
                          <p className="mt-0.5 text-[12.5px] text-muted">{l.summary ?? "—"}</p>
                          {actor ? <p className="mt-0.5 text-[11.5px] text-subtle">By {actor}</p> : null}
                        </div>
                      </li>
                    );
                  })}
                </ol>
              )}
            </Card>
          ) : null}
        </div>
      </div>
    </div>
  );
}


