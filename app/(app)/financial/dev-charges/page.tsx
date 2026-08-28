import Link from "next/link";
import { requireStaff } from "@/lib/server/auth";
import { listDevCharges } from "@/lib/repositories/devCharge.repository";
import { getLedger } from "@/lib/repositories/ledger.repository";
import { getCustomersByIds } from "@/lib/repositories/customer.repository";
import { PageHeader, SearchBar } from "@/components/ui/page-header";
import { Money } from "@/components/ui/money";
import { StatusPill } from "@/components/ui/status-pill";
import { EmptyState } from "@/components/ui/feedback";
import { Pagination } from "@/components/ui/pagination";
import { formatDate } from "@/utils/format";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 30;

export default async function DevChargesPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string; status?: string }>;
}) {
  await requireStaff();
  const { page, status } = await searchParams;
  const pageNum = Math.max(1, Number(page) || 1);
  const statusFilter = status === "ACTIVE" || status === "CANCELLED" ? status : undefined;

  const result = await listDevCharges({
    page: pageNum,
    pageSize: PAGE_SIZE,
    ...(statusFilter ? { status: statusFilter } : {}),
  });
  const ledgers = await Promise.all(result.rows.map((r) => getLedger(r.bmr_id)));
  const customers = await getCustomersByIds([...new Set(ledgers.filter(Boolean).map((l) => l!.customer_id))]);
  const customerMap = new Map(customers.map((c) => [c.id, c]));
  const base = `/financial/dev-charges?status=${statusFilter ?? ""}`;

  return (
    <div className="space-y-5">
      <PageHeader title="Development Charges" subtitle={`${result.total} charge${result.total === 1 ? "" : "s"}`} backHref="/financial/payments" />

      <div className="flex flex-wrap items-center gap-2">
        <SearchBar placeholder="BMR number" />
        <div className="flex gap-1 rounded-md border border-edge p-0.5">
          {[
            { label: "All", value: "" },
            { label: "Active", value: "ACTIVE" },
            { label: "Cancelled", value: "CANCELLED" },
          ].map((f) => (
            <Link
              key={f.value}
              href={`/financial/dev-charges?status=${f.value}`}
              className={
                "rounded px-3 py-1 text-xs font-medium transition-colors " +
                ((statusFilter ?? "") === f.value ? "bg-accent text-accent-foreground" : "text-muted hover:bg-surface-muted hover:text-foreground")
              }
            >
              {f.label}
            </Link>
          ))}
        </div>
      </div>

      {result.rows.length === 0 ? (
        <EmptyState title="No development charges" />
      ) : (
        <div className="overflow-hidden rounded-lg border border-edge bg-surface">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-edge bg-surface-muted text-left text-xs uppercase tracking-wide text-muted">
                  <th className="px-4 py-2.5">Label</th>
                  <th className="px-4 py-2.5">BMR</th>
                  <th className="px-4 py-2.5 max-lg:hidden">Customer</th>
                  <th className="px-4 py-2.5 text-right">Due</th>
                  <th className="px-4 py-2.5 text-right max-md:hidden">Paid</th>
                  <th className="px-4 py-2.5 max-sm:hidden">Date</th>
                  <th className="px-4 py-2.5">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-edge">
                {result.rows.map((r, i) => {
                  const ledger = ledgers[i];
                  return (
                    <tr key={r.id} className="hover:bg-surface-muted">
                      <td className="px-4 py-2.5 font-medium text-foreground">{r.label}</td>
                      <td className="px-4 py-2.5">
                        <Link href={`/bmrs/${r.bmr_id}`} className="text-foreground hover:underline">
                          BMR {ledger?.bmr_number ?? "—"}
                        </Link>
                      </td>
                      <td className="px-4 py-2.5 text-muted max-lg:hidden">
                        {ledger ? customerMap.get(ledger.customer_id)?.full_name ?? "—" : "—"}
                      </td>
                      <td className="px-4 py-2.5 text-right font-medium tabular-nums text-foreground">
                        <Money value={r.amount_due} />
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums text-success max-md:hidden">
                        <Money value={r.paid_amount} />
                      </td>
                      <td className="px-4 py-2.5 text-muted max-sm:hidden">{formatDate(r.created_at)}</td>
                      <td className="px-4 py-2.5">
                        <StatusPill status={r.status} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <Pagination page={pageNum} pageSize={PAGE_SIZE} total={result.total} basePath={base} />
        </div>
      )}
    </div>
  );
}