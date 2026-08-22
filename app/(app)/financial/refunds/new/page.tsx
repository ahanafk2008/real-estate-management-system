import { requireStaff } from "@/lib/server/auth";
import { getPayment, listPaymentAllocations } from "@/lib/repositories/payment.repository";
import { getLedger } from "@/lib/repositories/ledger.repository";
import { getCustomer } from "@/lib/repositories/customer.repository";
import { getInstallmentsByIds } from "@/lib/repositories/installment.repository";
import { getDevChargesByIds } from "@/lib/repositories/devCharge.repository";
import { getBmrPropertiesByIds } from "@/lib/repositories/bmr.repository";
import { getPropertiesByIds } from "@/lib/repositories/property.repository";
import { listActiveAdmins } from "@/lib/repositories/profile.repository";
import { PageHeader } from "@/components/ui/page-header";
import { RefundWizard, type RefundAllocationTarget, type RefundPaymentData } from "@/components/refund/wizard";
import { PaymentPicker } from "@/components/refund/payment-picker";
import { titleCase } from "@/utils/format";

export const dynamic = "force-dynamic";

export default async function NewRefundPage({
  searchParams,
}: {
  searchParams: Promise<{ payment?: string }>;
}) {
  await requireStaff();
  const { payment } = await searchParams;

  let initial: RefundPaymentData | null = null;
  if (payment) {
    initial = await loadPayment(payment);
  }
  const admins = await listActiveAdmins();

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <PageHeader title="Issue Refund" subtitle="Admin approves; refunds cover whole allocations" backHref="/financial/payments" />
      <div className="rounded-lg border border-edge bg-surface p-5">
        <PaymentPicker initialPaymentId={initial?.paymentId} />
      </div>
      {initial ? <RefundWizard payment={initial} admins={admins} /> : null}
    </div>
  );
}

async function loadPayment(paymentId: string): Promise<RefundPaymentData> {
  const [payment, allocations, admins] = await Promise.all([
    getPayment(paymentId),
    listPaymentAllocations(paymentId),
    listActiveAdmins(),
  ]);
  if (!payment) throw new Error("Payment not found");

  const ledger = await getLedger(payment.bmr_id);
  const customer = ledger ? await getCustomer(ledger.customer_id) : null;

  const active = allocations.filter((a) => a.status === "ACTIVE");
  const [installments, devCharges, bmrProps] = await Promise.all([
    getInstallmentsByIds(active.map((a) => a.installment_id).filter(Boolean) as string[]),
    getDevChargesByIds(active.map((a) => a.development_charge_id).filter(Boolean) as string[]),
    getBmrPropertiesByIds(active.map((a) => a.bmr_property_id).filter(Boolean) as string[]),
  ]);
  const properties = await getPropertiesByIds(bmrProps.map((p) => p.property_id));
  const propertyMap = new Map(properties.map((p) => [p.id, p]));
  const instMap = new Map(installments.map((i) => [i.id, i]));
  const devMap = new Map(devCharges.map((d) => [d.id, d]));
  const propLinkMap = new Map(bmrProps.map((b) => [b.id, b]));

  const targets: RefundAllocationTarget[] = active.map((a) => {
    let label = "Payment allocation";
    if (a.allocation_type === "INSTALLMENT") {
      label = `Installment ${instMap.get(a.installment_id ?? "")?.installment_no ?? "—"}`;
    } else if (a.allocation_type === "DEV_CHARGE") {
      label = devMap.get(a.development_charge_id ?? "")?.label ?? "Development charge";
    } else {
      const bp = propLinkMap.get(a.bmr_property_id ?? "");
      label = `Booking money — Plot ${propertyMap.get(bp?.property_id ?? "")?.plot_number ?? "—"}`;
    }
    return { allocationId: a.id, label: `${label} (${titleCase(a.allocation_type)})`, amount: a.amount };
  });

  return {
    paymentId: payment.id,
    bmrId: payment.bmr_id,
    receiptNumber: payment.receipt_number ?? "—",
    bmrNumber: ledger?.bmr_number ?? 0,
    customerName: customer?.full_name ?? "—",
    paymentDate: payment.payment_date,
    targets,
    defaultApprover: admins.length === 1 ? admins[0].id : undefined,
  };
}