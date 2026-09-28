import { notFound } from "next/navigation";
import { requireStaff } from "@/lib/server/auth";
import { isUuid } from "@/lib/server/validation";
import { getLedger } from "@/lib/repositories/ledger.repository";
import { getCustomer } from "@/lib/repositories/customer.repository";
import { getBmr } from "@/lib/repositories/bmr.repository";
import { getInstallmentSchedule } from "@/lib/repositories/installment.repository";
import { listDevelopmentCharges } from "@/lib/repositories/devCharge.repository";
import { listBmrProperties } from "@/lib/repositories/bmr.repository";
import { getPropertiesByIds } from "@/lib/repositories/property.repository";
import { getProject } from "@/lib/repositories/project.repository";
import { PageHeader } from "@/components/ui/page-header";
import { RecordPaymentWizard } from "@/components/payment/record-wizard";
import { BmrPicker } from "@/components/payment/bmr-picker";
import type { Target } from "../types";

export const dynamic = "force-dynamic";

export default async function RecordPaymentPage({
  searchParams,
}: {
  searchParams: Promise<{ bmr?: string }>;
}) {
  await requireStaff();
  const { bmr } = await searchParams;

  // A malformed ?bmr= value would hit PostgREST as invalid UUID syntax;
  // unknown ids already 404 via loadBmrData, so malformed ones do too.
  if (bmr && !isUuid(bmr)) notFound();

  let initial: Awaited<ReturnType<typeof loadBmrData>> | null = null;
  if (bmr) initial = await loadBmrData(bmr);

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <PageHeader
        title="Record Payment"
        subtitle="Admin decides how the payment is allocated"
        backHref="/financial/payments"
      />
      <div className="rounded-lg border border-edge bg-surface p-5">
        <BmrPicker initialBmrNumber={initial?.bmrNumber} />
      </div>
      {initial ? <RecordPaymentWizard initial={initial} /> : null}
    </div>
  );
}

async function loadBmrData(bmrId: string) {
  const [bmr, ledger] = await Promise.all([getBmr(bmrId), getLedger(bmrId)]);
  if (!bmr || !ledger) notFound();

  const [customer, project, installments, devCharges, links] = await Promise.all([
    getCustomer(ledger.customer_id),
    getProject(bmr.project_id),
    getInstallmentSchedule(bmrId),
    listDevelopmentCharges(bmrId),
    listBmrProperties(bmrId),
  ]);

  const properties = await getPropertiesByIds(links.map((l) => l.property_id));
  const propertyMap = new Map(properties.map((p) => [p.id, p]));

  const targets: Target[] = [];
  for (const link of links) {
    const available = link.booking_money_amount - link.booking_money_received;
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
    // Installments can be funded partially (client-confirmed change, migration
    // 00034; apply_allocation_plan caps every allocation at the installment's
    // remaining balance). Any ACTIVE installment with a remaining balance is
    // allocatable. `available` derives from the authoritative paid_amount
    // cache so an installment can never be over-allocated here.
    const available = i.amount - i.paid_amount;
    if (i.status === "ACTIVE" && available > 0) {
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
    const available = d.amount_due - d.paid_amount;
    if (d.status === "ACTIVE" && available > 0) {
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

  return {
    bmrId: bmr.id,
    bmrNumber: bmr.bmr_number,
    customerName: customer?.full_name ?? "—",
    projectName: project?.name ?? "—",
    ledger: { payable: ledger.total_payable, paid: ledger.total_paid, remaining: ledger.remaining },
    targets,
  };
}