import Link from "next/link";
import { requireAdmin } from "@/lib/server/auth";
import { getPayment, listPaymentAllocations, type PaymentRow } from "@/lib/repositories/payment.repository";
import { getBmr, type BmrRow } from "@/lib/repositories/bmr.repository";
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
  await requireAdmin();
  const { payment } = await searchParams;

  let initial: RefundPaymentData | null = null;
  let ineligibleReason: string | null = null;
  let paymentNotFound = false;
  if (payment) {
    const loaded = await loadPayment(payment);
    if (!loaded) {
      // Unknown / nonexistent payment id: graceful empty state. Never select
      // another payment, never leak server error text.
      paymentNotFound = true;
    } else if (loaded.paymentStatus !== "ACTIVE") {
      // Mirror the server-side refund_payment guard: refunds only against ACTIVE
      // payments on ACTIVE BMRs. Do not render a wizard that is guaranteed to be
      // rejected on submit.
      ineligibleReason = `This payment is ${titleCase(loaded.paymentStatus)}; refunds can only be issued against ACTIVE payments.`;
    } else if (loaded.bmrStatus !== "ACTIVE") {
      ineligibleReason = `This payment's BMR is ${titleCase(loaded.bmrStatus ?? "unavailable")}; refunds are unavailable while the BMR is not active.`;
    } else {
      initial = loaded.data;
    }
  }
  const admins = await listActiveAdmins();

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <PageHeader title="Issue Refund" subtitle="Admin approves; refunds cover whole allocations" backHref="/financial/refunds" />
      {paymentNotFound ? (
        <div className="rounded-lg border border-edge bg-surface p-5">
          <p className="text-sm font-medium text-foreground">Payment not found</p>
          <p className="mt-1 text-sm text-muted">
            No payment exists for this reference. Choose a payment below, or return to the refunds list.
          </p>
          <Link
            href="/financial/refunds"
            className="mt-3 inline-flex items-center text-[13px] font-medium text-accent hover:underline"
          >
            Back to Refunds
          </Link>
        </div>
      ) : null}
      {ineligibleReason ? (
        <div className="rounded-lg border border-edge bg-surface p-5">
          <p className="text-sm font-medium text-foreground">Refund unavailable</p>
          <p className="mt-1 text-sm text-muted">{ineligibleReason}</p>
        </div>
      ) : null}
      <div className="rounded-lg border border-edge bg-surface p-5">
        <PaymentPicker initialPaymentId={initial?.paymentId} />
      </div>
      {initial ? <RefundWizard payment={initial} admins={admins} /> : null}
    </div>
  );
}

async function loadPayment(
  paymentId: string
): Promise<{
  data: RefundPaymentData;
  paymentStatus: PaymentRow["status"];
  bmrStatus: BmrRow["status"] | null;
} | null> {
  // A malformed UUID would make PostgREST reject the filter with 22P02 before
  // maybeSingle can return null — treat it as "not found" for a graceful UI.
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(paymentId)) {
    return null;
  }
  let payment: PaymentRow | null;
  let allocations: Awaited<ReturnType<typeof listPaymentAllocations>>;
  let admins: Awaited<ReturnType<typeof listActiveAdmins>>;
  try {
    [payment, allocations, admins] = await Promise.all([
      getPayment(paymentId),
      listPaymentAllocations(paymentId),
      listActiveAdmins(),
    ]);
  } catch (error) {
    // A well-formed but nonexistent id resolves to null via maybeSingle, not a
    // throw. A throw here means a malformed filter value (e.g. PostgREST 22P02
    // for a non-UUID string) — treat exactly that as "not found" UI rather
    // than crashing the page. All other failures rethrow so genuine
    // infrastructure errors stay visible instead of masquerading as not-found.
    const message = error instanceof Error ? error.message : "";
    const code = typeof error === "object" && error !== null && "code" in error ? String((error as { code: unknown }).code) : "";
    if (code === "22P02" || /invalid input syntax/i.test(message)) return null;
    throw error;
  }
  if (!payment) return null;
  const bmr = await getBmr(payment.bmr_id);

  let ledger: Awaited<ReturnType<typeof getLedger>>;
  let customer: Awaited<ReturnType<typeof getCustomer>>;
  try {
    ledger = await getLedger(payment.bmr_id);
    customer = ledger ? await getCustomer(ledger.customer_id) : null;
  } catch {
    // Context joins are display-only; a ledger/customer read failure must not
    // crash the wizard for a payment that exists.
    ledger = null;
    customer = null;
  }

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
    data: {
      paymentId: payment.id,
      bmrId: payment.bmr_id,
      receiptNumber: payment.receipt_number ?? "—",
      bmrNumber: ledger?.bmr_number ?? "—",
      customerName: customer?.full_name ?? "—",
      paymentDate: payment.payment_date,
      targets,
      defaultApprover: admins.length === 1 ? admins[0].id : undefined,
    },
    paymentStatus: payment.status,
    bmrStatus: bmr?.status ?? null,
  };
}