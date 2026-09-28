import { notFound } from "next/navigation";
import { requireStaff } from "@/lib/server/auth";
import { isUuid } from "@/lib/server/validation";
import { getPayment, listPaymentAllocations } from "@/lib/repositories/payment.repository";
import { getLedger } from "@/lib/repositories/ledger.repository";
import { getCustomer } from "@/lib/repositories/customer.repository";
import { getBmr, listBmrProperties } from "@/lib/repositories/bmr.repository";
import { getProject } from "@/lib/repositories/project.repository";
import { getInstallmentSchedule } from "@/lib/repositories/installment.repository";
import { listDevelopmentCharges } from "@/lib/repositories/devCharge.repository";
import { getPropertiesByIds } from "@/lib/repositories/property.repository";
import { getSettlementAuditForPayment } from "@/lib/repositories/settlement.repository";
import { PageHeader } from "@/components/ui/page-header";
import { EditPaymentForm } from "@/components/payment/edit-form";
import { titleCase } from "@/utils/format";
import type { Target } from "../../types";

export const dynamic = "force-dynamic";

export default async function EditPaymentPage({ params }: { params: Promise<{ id: string }> }) {
  await requireStaff();
  const { id } = await params;
  // Same malformed-UUID guard as the detail page: avoid leaking the raw
  // Postgres UUID-syntax error through the error boundary.
  if (!isUuid(id)) notFound();
  const [payment, allocations] = await Promise.all([getPayment(id), listPaymentAllocations(id)]);
  if (!payment) notFound();

  const [bmr, ledger] = await Promise.all([getBmr(payment.bmr_id), getLedger(payment.bmr_id)]);
  if (!bmr || !ledger) notFound();

  // Mirror the server-side edit_payment guard: the BMR must be ACTIVE. Instead
  // of rendering a form that is guaranteed to be rejected on submit, explain
  // why editing is unavailable (settlement-aware wording).
  if (bmr.status !== "ACTIVE") {
    const isSettlement = (await getSettlementAuditForPayment(payment)) !== null;
    return (
      <div className="mx-auto max-w-3xl space-y-5">
        <PageHeader
          title="Edit Payment"
          subtitle={`${payment.receipt_number ?? "Payment"} · BMR ${ledger.bmr_number}`}
          backHref={`/financial/payments/${payment.id}`}
        />
        <div className="rounded-lg border border-edge bg-surface p-5">
          {isSettlement ? (
            <div className="space-y-1">
              <p className="text-sm font-medium text-foreground">Settlement payment</p>
              <p className="text-sm text-muted">
                Editing and refunds are unavailable while the BMR is completed.
              </p>
            </div>
          ) : (
            <p className="text-sm text-muted">
              This payment cannot be edited because its BMR is {titleCase(bmr.status)}. Financial
              records of a {titleCase(bmr.status)} BMR are frozen.
            </p>
          )}
          <p className="mt-3 text-xs text-subtle">
            <a href={`/financial/payments/${payment.id}`} className="hover:underline">
              Back to payment
            </a>
          </p>
        </div>
      </div>
    );
  }

  const [customer, project, installments, devCharges, links] = await Promise.all([
    getCustomer(ledger.customer_id),
    getProject(bmr.project_id),
    getInstallmentSchedule(payment.bmr_id),
    listDevelopmentCharges(payment.bmr_id),
    listBmrProperties(payment.bmr_id),
  ]);

  const properties = await getPropertiesByIds(links.map((l) => l.property_id));
  const propertyMap = new Map(properties.map((p) => [p.id, p]));

  function currentAllocated(type: string, targetId: string): number {
    return allocations
      .filter((a) => a.status === "ACTIVE" && a.allocation_type === type)
      .filter((a) => {
        if (type === "BOOKING") return a.bmr_property_id === targetId;
        if (type === "INSTALLMENT") return a.installment_id === targetId;
        if (type === "DEV_CHARGE") return a.development_charge_id === targetId;
        return false;
      })
      .reduce((s, a) => s + a.amount, 0);
  }

  const targets: Target[] = [];
  for (const link of links) {
    const nowAvailable = link.booking_money_amount - link.booking_money_received;
    const available = nowAvailable + currentAllocated("BOOKING", link.id);
    if (available > 0) {
      targets.push({
        key: `booking:${link.id}`,
        type: "BOOKING",
        targetId: link.id,
        bmrPropertyId: link.id,
        label: `Booking money — Plot ${propertyMap.get(link.property_id)?.plot_number ?? "—"}`,
        available,
        fixed: false,
      });
    }
  }
  for (const i of installments) {
    const nowAvailable = i.status === "ACTIVE" ? i.amount - i.paid_amount : 0;
    const available = nowAvailable + currentAllocated("INSTALLMENT", i.id);
    if (available > 0) {
      targets.push({
        key: `inst:${i.id}`,
        type: "INSTALLMENT",
        targetId: i.id,
        bmrPropertyId: null,
        label: `Installment ${i.installment_no}`,
        available,
        fixed: false,
      });
    }
  }
  for (const d of devCharges) {
    const nowAvailable = d.status === "ACTIVE" ? d.amount_due - d.paid_amount : 0;
    const available = nowAvailable + currentAllocated("DEV_CHARGE", d.id);
    if (available > 0) {
      targets.push({
        key: `dev:${d.id}`,
        type: "DEV_CHARGE",
        targetId: d.id,
        bmrPropertyId: null,
        label: d.label ?? "Development charge",
        available,
        fixed: false,
      });
    }
  }

  const preselected: Record<string, number> = {};
  for (const a of allocations) {
    if (a.status !== "ACTIVE") continue;
    let key: string | null = null;
    if (a.allocation_type === "BOOKING" && a.bmr_property_id) key = `booking:${a.bmr_property_id}`;
    else if (a.allocation_type === "INSTALLMENT" && a.installment_id) key = `inst:${a.installment_id}`;
    else if (a.allocation_type === "DEV_CHARGE" && a.development_charge_id) key = `dev:${a.development_charge_id}`;
    if (key) preselected[key] = (preselected[key] ?? 0) + a.amount;
  }

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <PageHeader
        title="Edit Payment"
        subtitle={`${payment.receipt_number ?? "Payment"} · BMR ${ledger.bmr_number}`}
        backHref={`/financial/payments/${payment.id}`}
      />
      <div className="rounded-lg border border-edge bg-surface p-5">
        <EditPaymentForm
          payment={{
            id: payment.id,
            bmrNumber: ledger.bmr_number,
            customerName: customer?.full_name ?? "—",
            projectName: project?.name ?? "—",
            amount: payment.amount,
            paymentDate: payment.payment_date,
            method: payment.method,
            receiptNumber: payment.receipt_number ?? "",
            chequeNumber: payment.cheque_number ?? "",
            chequeDate: payment.cheque_date ?? "",
            bankName: payment.bank_name ?? "",
            mobileBankingProvider: payment.mobile_banking_provider ?? "",
            transactionReference: payment.transaction_reference ?? "",
            notes: payment.notes ?? "",
          }}
          targets={targets}
          preselected={preselected}
        />
      </div>
    </div>
  );
}