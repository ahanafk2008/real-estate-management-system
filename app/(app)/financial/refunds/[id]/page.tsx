import Link from "next/link";
import { notFound } from "next/navigation";
import { requireStaff } from "@/lib/server/auth";
import { getRefund, listRefundAllocations } from "@/lib/repositories/refund.repository";
import { getPayment, listPaymentAllocations } from "@/lib/repositories/payment.repository";
import { getLedger } from "@/lib/repositories/ledger.repository";
import { getCustomer } from "@/lib/repositories/customer.repository";
import { getInstallmentsByIds } from "@/lib/repositories/installment.repository";
import { getDevChargesByIds } from "@/lib/repositories/devCharge.repository";
import { getBmrPropertiesByIds } from "@/lib/repositories/bmr.repository";
import { getPropertiesByIds } from "@/lib/repositories/property.repository";
import { getProfilesByIds } from "@/lib/repositories/profile.repository";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardHeader } from "@/components/ui/card";
import { Money } from "@/components/ui/money";
import { StatusPill } from "@/components/ui/status-pill";
import { EmptyState } from "@/components/ui/feedback";
import { formatDate, titleCase } from "@/utils/format";
import { RefundActions } from "@/components/refund/actions";

export const dynamic = "force-dynamic";

export default async function RefundDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { profile } = await requireStaff();
  const isAdmin = profile.role === "ADMIN";
  const { id } = await params;

  const [refund, allocations] = await Promise.all([getRefund(id), listRefundAllocations(id)]);
  if (!refund) notFound();

  const [payment, ledger] = await Promise.all([getPayment(refund.payment_id), getLedger(refund.bmr_id)]);
  const customer = ledger ? await getCustomer(ledger.customer_id) : null;
  const paymentAllocations = payment ? await listPaymentAllocations(payment.id) : [];
  const allocMap = new Map(paymentAllocations.map((a) => [a.id, a]));

  // Refund lines are never dropped from the page: an ACTIVE refund's rows
  // reverse the payment allocations now, and a CANCELLED refund's rows are the
  // same records marked REVERSED by cancel_refund. Keeping both states visible
  // preserves the allocation history instead of blanking the table, and the
  // label lookups below must resolve REVERSED rows too.
  const [installments, devCharges, bmrProps] = await Promise.all([
    getInstallmentsByIds(
      allocations.map((a) => allocMap.get(a.payment_allocation_id)?.installment_id ?? "").filter(Boolean)
    ),
    getDevChargesByIds(
      allocations.map((a) => allocMap.get(a.payment_allocation_id)?.development_charge_id ?? "").filter(Boolean)
    ),
    getBmrPropertiesByIds(
      allocations.map((a) => allocMap.get(a.payment_allocation_id)?.bmr_property_id ?? "").filter(Boolean)
    ),
  ]);
  const properties = await getPropertiesByIds(bmrProps.map((p) => p.property_id));
  const propertyMap = new Map(properties.map((p) => [p.id, p]));
  const instMap = new Map(installments.map((i) => [i.id, i]));
  const devMap = new Map(devCharges.map((d) => [d.id, d]));
  const propLinkMap = new Map(bmrProps.map((b) => [b.id, b]));

  const [approver] = await getProfilesByIds([refund.approved_by]);
  const [recorder] = await getProfilesByIds([refund.recorded_by]);

  function allocLabel(paymentAllocationId: string): string {
    const a = allocMap.get(paymentAllocationId);
    if (!a) return "Allocation";
    if (a.allocation_type === "INSTALLMENT") {
      return `Installment ${instMap.get(a.installment_id ?? "")?.installment_no ?? "—"}`;
    }
    if (a.allocation_type === "DEV_CHARGE") {
      return devMap.get(a.development_charge_id ?? "")?.label ?? "Development charge";
    }
    const bp = propLinkMap.get(a.bmr_property_id ?? "");
    return `Booking money — Plot ${propertyMap.get(bp?.property_id ?? "")?.plot_number ?? "—"}`;
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title={`Refund of ${formatDate(refund.refund_date)}`}
        subtitle={customer?.full_name ?? "—"}
        backHref="/financial/refunds"
        // The two admin actions (PDF + cancel) keep their max-content width in
        // PageHeader while `shrink-0` is set; at 320px their cluster is wider
        // than the content column and pushed the page into horizontal scroll.
        // Giving the cluster its own full-width row on small screens lets the
        // buttons wrap instead of overflowing, and `sm:w-auto` restores the
        // original single-row header from 640px up.
        actionsClassName="w-full sm:w-auto"
        actions={
          <RefundActions refundId={refund.id} status={refund.status} isAdmin={isAdmin} amount={refund.amount} />
        }
      />

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        <Card>
          <CardHeader title="Refund details" />
          <dl className="divide-y divide-edge">
            <div className="flex items-start justify-between gap-3 px-4 py-2.5 text-sm">
              <dt className="text-muted">Amount</dt>
              <dd className="font-medium text-danger">
                <Money value={refund.amount} />
              </dd>
            </div>
            <div className="flex items-start justify-between gap-3 px-4 py-2.5 text-sm">
              <dt className="text-muted">Method</dt>
              <dd className="font-medium text-foreground">{titleCase(refund.method)}</dd>
            </div>
            <div className="flex items-start justify-between gap-3 px-4 py-2.5 text-sm">
              <dt className="text-muted">Status</dt>
              <dd>
                <StatusPill status={refund.status} />
              </dd>
            </div>
            <div className="flex items-start justify-between gap-3 px-4 py-2.5 text-sm">
              <dt className="text-muted">BMR</dt>
              <dd>
                {ledger ? (
                  <Link href={`/bmrs/${ledger.bmr_id}`} className="text-foreground hover:underline">
                    BMR {ledger.bmr_number}
                  </Link>
                ) : (
                  "—"
                )}
              </dd>
            </div>
            <div className="flex items-start justify-between gap-3 px-4 py-2.5 text-sm">
              <dt className="text-muted">Payment</dt>
              <dd>
                {payment ? (
                  <Link href={`/financial/payments/${payment.id}`} className="text-foreground hover:underline">
                    {payment.receipt_number ?? "Payment"}
                  </Link>
                ) : (
                  "—"
                )}
              </dd>
            </div>
            <div className="flex items-start justify-between gap-3 px-4 py-2.5 text-sm">
              <dt className="text-muted">Approved by</dt>
              <dd className="font-medium text-foreground">{approver?.full_name ?? "—"}</dd>
            </div>
            <div className="flex items-start justify-between gap-3 px-4 py-2.5 text-sm">
              <dt className="text-muted">Recorded by</dt>
              <dd className="font-medium text-foreground">{recorder?.full_name ?? "—"}</dd>
            </div>
            <div className="flex items-start justify-between gap-3 px-4 py-2.5 text-sm">
              <dt className="text-muted">Reason</dt>
              <dd className="max-w-[180px] text-right text-foreground">{refund.reason}</dd>
            </div>
          </dl>
        </Card>

        <div className="lg:col-span-2">
          <Card>
            <CardHeader
              title="Allocations reversed"
              description={
                refund.status === "CANCELLED"
                  ? "Kept as history — this refund was cancelled, so every line is reversed."
                  : undefined
              }
            />
            {allocations.length === 0 ? (
              <EmptyState title="No allocation lines" />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-edge bg-surface-muted text-left text-xs uppercase tracking-wide text-muted">
                      <th className="px-3 py-2">Target</th>
                      <th className="px-3 py-2 text-right">Amount</th>
                      <th className="px-3 py-2">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-edge">
                    {allocations.map((a) => (
                      <tr key={a.id}>
                        <td className="px-3 py-2.5 font-medium text-foreground">{allocLabel(a.payment_allocation_id)}</td>
                        <td className="px-3 py-2.5 text-right font-medium tabular-nums text-danger">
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
        </div>
      </div>
    </div>
  );
}