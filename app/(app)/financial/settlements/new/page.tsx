import { requireAdmin } from "@/lib/server/auth";
import { getLedger } from "@/lib/repositories/ledger.repository";
import { getBmr } from "@/lib/repositories/bmr.repository";
import { getCustomer } from "@/lib/repositories/customer.repository";
import { getProject } from "@/lib/repositories/project.repository";
import { PageHeader } from "@/components/ui/page-header";
import { SettlementForm } from "@/components/settlement/form";
import { SettlementBmrPicker } from "@/components/settlement/bmr-picker";

export const dynamic = "force-dynamic";

export default async function NewSettlementPage({
  searchParams,
}: {
  searchParams: Promise<{ bmr?: string }>;
}) {
  await requireAdmin();
  const { bmr } = await searchParams;

  let initial: Awaited<ReturnType<typeof loadBmr>> | null = null;
  if (bmr) initial = await loadBmr(bmr);

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <PageHeader
        title="Early Settlement"
        subtitle="Pay the entire remaining balance in one go"
        backHref="/financial/settlements"
      />
      <div className="rounded-lg border border-edge bg-surface p-5">
        <SettlementBmrPicker initialBmrNumber={initial?.bmrNumber} />
      </div>
      {initial ? <SettlementForm initial={initial} /> : null}
    </div>
  );
}

async function loadBmr(bmrId: string) {
  const [bmr, ledger] = await Promise.all([getBmr(bmrId), getLedger(bmrId)]);
  if (!bmr || !ledger) throw new Error("BMR not found");
  const [customer, project] = await Promise.all([
    getCustomer(ledger.customer_id),
    getProject(bmr.project_id),
  ]);
  return {
    bmrId: bmr.id,
    bmrNumber: bmr.bmr_number,
    customerName: customer?.full_name ?? "—",
    projectName: project?.name ?? "—",
    remaining: ledger.remaining,
    breakdown: {
      booking: ledger.booking_money_payable - ledger.booking_money_paid,
      installments: ledger.installments_payable - ledger.installments_paid,
      devCharges: ledger.dev_charges_payable - ledger.dev_charges_paid,
    },
  };
}