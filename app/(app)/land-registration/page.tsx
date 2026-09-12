import Link from "next/link";
import { requireAdmin } from "@/lib/server/auth";
import {
  listLandRegistrations,
  searchLandRegistrations,
} from "@/lib/repositories/landRegistration.repository";
import { getBmrsByIds } from "@/lib/repositories/bmr.repository";
import { getCustomersByIds } from "@/lib/repositories/customer.repository";
import { PageHeader, SearchBar } from "@/components/ui/page-header";
import { Button } from "@/components/ui/button";
import { Pagination } from "@/components/ui/pagination";
import { EmptyState } from "@/components/ui/feedback";
import { Icon } from "@/components/layout/icons";
import { formatDate } from "@/utils/format";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 50;

export default async function LandRegistrationPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string; q?: string }>;
}) {
  await requireAdmin();
  const { page, q } = await searchParams;
  const pageNum = Math.max(1, Number(page) || 1);
  const query = q?.trim() ?? "";

  // Server-side search scoped to land registrations only; empty q shows the
  // normal unfiltered list. Same convention as the Refunds/BMRs sections.
  const result = query
    ? await searchLandRegistrations(query, { page: pageNum, pageSize: PAGE_SIZE })
    : await listLandRegistrations({ page: pageNum, pageSize: PAGE_SIZE });

  const bmrs = await getBmrsByIds([...new Set(result.rows.map((r) => r.bmr_id))]);
  const bmrMap = new Map(bmrs.map((b) => [b.id, b]));
  const customers = await getCustomersByIds([...new Set(bmrs.map((b) => b.customer_id))]);
  const customerMap = new Map(customers.map((c) => [c.id, c]));

  return (
    <div className="space-y-4">
      <PageHeader
        title="Land Registration"
        subtitle="Completed deed records for client BMR accounts"
        actions={
          <Link href="/land-registration/new">
            <Button size="sm">New Registration</Button>
          </Link>
        }
      />

      <div className="flex flex-wrap items-center gap-2">
        <SearchBar defaultValue={query} placeholder="Search deed, BMR, customer or plot…" />
      </div>

      <div className="overflow-hidden rounded-lg border border-edge bg-surface">
        {result.rows.length === 0 ? (
          query ? (
            <EmptyState
              title="No matching registrations"
              description={`No land registrations found for “${query}”. Try a deed number, BMR number or customer name.`}
              action={
                <Link
                  href="/land-registration"
                  className="text-[13px] font-medium text-accent hover:underline"
                >
                  Clear search
                </Link>
              }
            />
          ) : (
            <EmptyState title="No land registrations yet" description="Record a completed deed for a BMR account." />
          )
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="border-b border-edge bg-surface-muted">
                  <th className="px-3 py-2 text-left text-xs font-medium uppercase tracking-wide text-muted">Deed Number</th>
                  <th className="px-3 py-2 text-left text-xs font-medium uppercase tracking-wide text-muted">Related BMR</th>
                  <th className="px-3 py-2 text-left text-xs font-medium uppercase tracking-wide text-muted max-lg:hidden">Customer</th>
                  <th className="px-3 py-2 text-left text-xs font-medium uppercase tracking-wide text-muted max-xl:hidden">Purchaser</th>
                  <th className="px-3 py-2 text-left text-xs font-medium uppercase tracking-wide text-muted max-xl:hidden">Seller</th>
                  <th className="px-3 py-2 text-right text-xs font-medium uppercase tracking-wide text-muted">Plot Size</th>
                  <th className="px-3 py-2 text-left text-xs font-medium uppercase tracking-wide text-muted max-md:hidden">Document</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-edge">
                {result.rows.map((r) => {
                  const bmr = bmrMap.get(r.bmr_id);
                  const customer = bmr ? customerMap.get(bmr.customer_id) : null;
                  return (
                    <tr key={r.id} className="hover:bg-surface-muted">
                      <td className="px-3 py-2.5">
                        <Link
                          href={`/land-registration/${r.id}`}
                          className="font-semibold text-foreground underline-offset-2 hover:underline"
                        >
                          {r.deed_number}
                        </Link>
                        <p className="text-xs text-muted">{formatDate(r.registration_date)}</p>
                      </td>
                      <td className="px-3 py-2.5">
                        <Link
                          href={`/bmrs/${r.bmr_id}`}
                          className="text-[13px] text-muted underline decoration-edge underline-offset-2 hover:text-foreground"
                        >
                          BMR {bmr?.bmr_number ?? "—"}
                        </Link>
                      </td>
                      <td className="px-3 py-2.5 text-muted max-lg:hidden">{customer?.full_name ?? "—"}</td>
                      <td className="px-3 py-2.5 text-muted max-xl:hidden">{r.purchaser_name}</td>
                      <td className="px-3 py-2.5 text-muted max-xl:hidden">{r.seller_name}</td>
                      <td className="px-3 py-2.5 text-right font-medium tabular-nums text-foreground">
                        {r.plot_size.toLocaleString("en-IN")} <span className="text-subtle">{r.plot_size_unit}</span>
                      </td>
                      <td className="px-3 py-2.5 max-md:hidden">
                        {r.document_storage_key ? (
                          <Link
                            href={`/api/land-registrations/documents/download?id=${r.id}`}
                            className="inline-flex items-center gap-1 rounded-[4px] border border-edge px-2 py-1 text-xs font-medium text-foreground hover:bg-surface-muted"
                          >
                            <Icon name="doc" className="h-3.5 w-3.5" />
                            View deed
                          </Link>
                        ) : (
                          <span className="text-xs text-subtle">No file</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <Pagination
          page={result.page}
          pageSize={PAGE_SIZE}
          total={result.total}
          basePath={query ? `/land-registration?q=${encodeURIComponent(query)}` : "/land-registration"}
        />
      </div>
    </div>
  );
}
