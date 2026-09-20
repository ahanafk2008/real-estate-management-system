import Link from "next/link";
import { requireStaff } from "@/lib/server/auth";
import { listPayments, searchPayments, listPaymentRefundSummaries } from "@/lib/repositories/payment.repository";
import { getLedgersByIds } from "@/lib/repositories/ledger.repository";
import { getCustomersByIds } from "@/lib/repositories/customer.repository";
import { PageHeader, SearchBar } from "@/components/ui/page-header";
import { Button } from "@/components/ui/button";
import { Money } from "@/components/ui/money";
import { StatusPill, MethodTag } from "@/components/ui/status-pill";
import { Pagination } from "@/components/ui/pagination";
import { EmptyState } from "@/components/ui/feedback";
import { formatDate } from "@/utils/format";
import type { PaymentStatus } from "@/lib/supabase/types";
import { derivePaymentState } from "@/lib/payments/payment-state";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 50;

export default async function PaymentsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; status?: string; page?: string }>;
}) {
  const { profile } = await requireStaff();
  const { q, status, page } = await searchParams;
  const pageNum = Math.max(1, Number(page) || 1);
  const statusFilter: PaymentStatus | undefined =
    status === "ACTIVE" || status === "CANCELLED" || status === "BOUNCED" ? status : undefined;

  const opts = { page: pageNum, pageSize: PAGE_SIZE, status: statusFilter };
  const result = q?.trim() ? await searchPayments(q.trim(), opts) : await listPayments(opts);

  const ledgers = await getLedgersByIds(result.rows.map((p) => p.bmr_id));
  const [refundSummaries, customers] = await Promise.all([
    listPaymentRefundSummaries(result.rows.map((p) => p.id)),
    getCustomersByIds([...new Set(ledgers.map((l) => l.customer_id).filter(Boolean) as string[])]),
  ]);
  const ledgerMap = new Map(ledgers.map((l) => [l.bmr_id, l]));
  const refundMap = new Map(refundSummaries.map((r) => [r.payment_id, r]));
  const customerMap = new Map(customers.map((c) => [c.id, c]));

  const base = `/financial/payments?q=${encodeURIComponent(q ?? "")}&status=${statusFilter ?? ""}`;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Payments"
        subtitle={`${result.total} payment${result.total === 1 ? "" : "s"}`}
        actions={
          // Batch 4W: recording a payment is a class-A normal operation —
          // STAFF and ADMIN both reach it (the service and the RPC gate it).
          <Link href="/financial/payments/new">
            <Button size="sm">Record Payment</Button>
          </Link>
        }
      />

      <div className="flex flex-wrap items-center gap-2">
        <SearchBar defaultValue={q} placeholder="Search receipt, cheque or reference…" hiddenFields={{ status: statusFilter }} />
        <div className="flex gap-1 rounded-md border border-edge p-0.5">
          {[
            { label: "All", value: "" },
            { label: "Active", value: "ACTIVE" },
            { label: "Cancelled", value: "CANCELLED" },
            { label: "Bounced", value: "BOUNCED" },
          ].map((f) => (
            <Link
              key={f.value}
              href={`/financial/payments?q=${encodeURIComponent(q ?? "")}&status=${f.value}`}
              className={
                "rounded px-3 py-1 text-xs font-medium filter-chip " +
                ((statusFilter ?? "") === f.value ? "bg-accent text-accent-foreground" : "text-muted hover:bg-surface-muted hover:text-foreground")
              }
            >
              {f.label}
            </Link>
          ))}
        </div>
      </div>

      <div className="overflow-hidden rounded-lg border border-edge bg-surface">
        {result.rows.length === 0 ? (
          <EmptyState title="No payments found" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="border-b border-edge bg-surface-muted">
                  <th className="px-3 py-2 text-left text-xs font-medium uppercase tracking-wide text-muted">Receipt</th>
                  <th className="px-3 py-2 text-left text-xs font-medium uppercase tracking-wide text-muted max-md:hidden">BMR</th>
                  <th className="px-3 py-2 text-left text-xs font-medium uppercase tracking-wide text-muted max-lg:hidden">Customer</th>
                  <th className="px-3 py-2 text-right text-xs font-medium uppercase tracking-wide text-muted">Amount</th>
                  <th className="px-3 py-2 text-left text-xs font-medium uppercase tracking-wide text-muted max-lg:hidden">Method</th>
                  <th className="px-3 py-2 text-left text-xs font-medium uppercase tracking-wide text-muted max-sm:hidden">Date</th>
                  <th className="px-3 py-2 text-left text-xs font-medium uppercase tracking-wide text-muted">Status</th>
                  <th className="px-3 py-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-edge">
                {result.rows.map((p) => {
                  const ledger = ledgerMap.get(p.bmr_id);
                  const refund = refundMap.get(p.id);
                  return (
                    <tr key={p.id} className="hover:bg-surface-muted">
                      <td className="px-3 py-2.5 font-medium">
                        <Link href={`/financial/payments/${p.id}`} className="text-foreground hover:underline">
                          {p.receipt_number ?? "—"}
                        </Link>
                      </td>
                      <td className="px-3 py-2.5 max-md:hidden">
                        <Link href={`/bmrs/${p.bmr_id}`} className="text-foreground hover:underline">
                          BMR {ledger?.bmr_number ?? "—"}
                        </Link>
                      </td>
                      <td className="px-3 py-2.5 text-muted max-lg:hidden">
                        {ledger ? (ledger.customer_id ? customerMap.get(ledger.customer_id)?.full_name ?? "—" : "—") : "—"}
                      </td>
                      <td className="px-3 py-2.5 text-right font-medium tabular-nums text-foreground">
                        <Money value={p.amount} />
                        {refund && (refund.refunded_amount ?? 0) > 0 ? (
                          <p className="mt-0.5 text-[11px] font-normal leading-none text-danger">
                            Net <Money value={refund.net_received} />
                          </p>
                        ) : null}
                      </td>
                      <td className="px-3 py-2.5 max-lg:hidden">
                        <MethodTag method={p.method} />
                      </td>
                      <td className="px-3 py-2.5 text-muted max-sm:hidden">{formatDate(p.payment_date)}</td>
                      <td className="px-3 py-2.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <StatusPill status={p.status} />
                          {/* Derived state (never changes payments.status): an ACTIVE
                              payment whose BMR is no longer ACTIVE is valid but locked —
                              the DB rejects every mutation on a COMPLETED/CANCELLED BMR
                              (migration 00042). "Active" alone would wrongly imply the
                              payment is still editable. */}
                          {p.status === "ACTIVE" && ledger && ledger.bmr_status !== "ACTIVE" ? (
                            <StatusPill
                              status="FINALIZED"
                              label="Finalized"
                              tone="neutral"
                              withDot={false}
                              title={derivePaymentState(p.status, ledger.bmr_status).reason}
                            />
                          ) : null}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        <Link href={`/financial/payments/${p.id}`} className="text-xs font-medium text-muted hover:text-foreground">
                          Open
                        </Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <Pagination page={pageNum} pageSize={PAGE_SIZE} total={result.total} basePath={base} />
      </div>
    </div>
  );
}