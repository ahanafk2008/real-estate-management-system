import { notFound } from "next/navigation";
import { requireStaff } from "@/lib/server/auth";
import { getBmr } from "@/lib/repositories/bmr.repository";
import { getLedger } from "@/lib/repositories/ledger.repository";
import { listProperties } from "@/lib/repositories/property.repository";
import { PageHeader } from "@/components/ui/page-header";
import { LinkPlotForm } from "@/components/bmr/link-plot-form";

export const dynamic = "force-dynamic";

export default async function LinkPlotPage({ params }: { params: Promise<{ id: string }> }) {
  await requireStaff();
  const { id } = await params;
  const [bmr, ledger] = await Promise.all([getBmr(id), getLedger(id)]);
  if (!bmr || !ledger) notFound();

  const { rows: properties } = await listProperties({ status: "AVAILABLE", pageSize: 500 });

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <PageHeader
        title={`Link plot to BMR ${ledger.bmr_number}`}
        subtitle="Booking money terms are created for the linked plot"
        backHref={`/bmrs/${id}`}
      />
      <div className="rounded-lg border border-edge bg-surface p-5">
        <LinkPlotForm
          bmrId={bmr.id}
          bmrNumber={ledger.bmr_number ?? "—"}
          properties={properties}
        />
      </div>
    </div>
  );
}