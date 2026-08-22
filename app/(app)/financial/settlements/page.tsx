import Link from "next/link";
import { requireStaff } from "@/lib/server/auth";
import { listCompletedBmrIds } from "@/lib/repositories/bmr.repository";
import { getLedger } from "@/lib/repositories/ledger.repository";
import { getCustomersByIds } from "@/lib/repositories/customer.repository";
import { PageHeader } from "@/components/ui/page-header";
import { Money } from "@/components/ui/money";
import { EmptyState } from "@/components/ui/feedback";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 20;

export default async function SettlementsPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string }>;
}) {
  await requireStaff();
  const { page } = await searchParams;
  const current = Math.max(1, Number(page) || 1);

  const ids = await listCompletedBmrIds(500);
  const total = ids.length;
  const paged = ids.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE);
  const ledgers = (await Promise.all(paged.map((id) => getLedger(id)))).filter(Boolean);
  const customers = await getCustomersByIds([...new Set(ledgers.map((l) => l!.customer_id))]);
  const customerMap = new Map(customers.map((c) => [c.id, c]));

  return (
    <div className="space-y-5">
      <PageHeader
        title="Settlements"
        subtitle="BMRs fully paid and completed"
        backHref="/financial/payments"
        actions={
          <Link href="/financial/settlements/new" className="text-sm font-medium text-foreground underline underline-offset-4 hover:text-muted">
            New settlement
          </Link>
        }
      />
      {total === 0 ? (
        <EmptyState title="No settlements yet" />
      ) : (
        <>
          <div className="overflow-hidden rounded-lg border border-edge bg-surface">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-edge bg-surface-muted text-left text-xs uppercase tracking-wide text-muted">
                    <th className="px-4 py-2.5">BMR</th>
                    <th className="px-4 py-2.5 max-md:hidden">Customer</th>
                    <th className="px-4 py-2.5 text-right max-md:hidden">Paid</th>
                    <th className="px-4 py-2.5 text-right">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-edge">
                  {ledgers.map((l) => (
                    <tr key={l!.bmr_id} className="hover:bg-surface-muted">
                      <td className="px-4 py-2.5">
                        <Link href={`/bmrs/${l!.bmr_id}`} className="font-semibold text-foreground hover:underline">
                          BMR {l!.bmr_number}
                        </Link>
                      </td>
                      <td className="px-4 py-2.5 text-muted max-md:hidden">
                        {customerMap.get(l!.customer_id)?.full_name ?? "—"}
                      </td>
                      <td className="px-4 py-2.5 text-right font-medium tabular-nums text-success max-md:hidden">
                        <Money value={l!.total_paid} />
                      </td>
                      <td className="px-4 py-2.5 text-right font-medium tabular-nums text-foreground">
                        <Money value={l!.total_payable} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          <p className="text-xs text-muted">
            Showing {(current - 1) * PAGE_SIZE + 1}–{Math.min(current * PAGE_SIZE, total)} of {total} settlements
          </p>
        </>
      )}
    </div>
  );
}