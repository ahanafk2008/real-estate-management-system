import { requireStaff } from "@/lib/server/auth";
import { getBmr } from "@/lib/repositories/bmr.repository";
import { PageHeader } from "@/components/ui/page-header";
import { TransferForm } from "@/components/ownership/transfer-form";

export const dynamic = "force-dynamic";

export default async function NewTransferPage({
  searchParams,
}: {
  searchParams: Promise<{ bmr?: string }>;
}) {
  await requireStaff();
  const { bmr } = await searchParams;
  const initialBmr = bmr ? await getBmr(bmr) : null;
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <PageHeader title="New Ownership Transfer" subtitle="Transfer a BMR to a new owner" backHref="/ownership/transfers" />
      <TransferForm initialBmr={initialBmr ? { id: initialBmr.id, number: initialBmr.bmr_number } : null} />
    </div>
  );
}