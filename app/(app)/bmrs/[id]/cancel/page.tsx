import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/server/auth";
import { getBmr } from "@/lib/repositories/bmr.repository";
import { getLedger } from "@/lib/repositories/ledger.repository";
import { getCustomer } from "@/lib/repositories/customer.repository";
import { PageHeader } from "@/components/ui/page-header";
import { CancelBmrForm } from "@/components/bmr/cancel-form";

export const dynamic = "force-dynamic";

export default async function CancelBmrPage({ params }: { params: Promise<{ id: string }> }) {
  await requireAdmin();
  const { id } = await params;
  const [bmr, ledger] = await Promise.all([getBmr(id), getLedger(id)]);
  if (!bmr || !ledger) notFound();
  const customer = await getCustomer(ledger.customer_id);

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <PageHeader title={`Cancel BMR ${ledger.bmr_number}`} subtitle={customer?.full_name ?? "—"} backHref={`/bmrs/${id}`} />
      <div className="rounded-lg border border-edge bg-surface p-5">
        <CancelBmrForm
          bmrId={bmr.id}
          bmrNumber={ledger.bmr_number ?? "—"}
          payable={ledger.total_payable}
          paid={ledger.total_paid}
        />
      </div>
    </div>
  );
}