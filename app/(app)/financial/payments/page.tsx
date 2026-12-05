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
import { Icon } from "@/components/layout/icons";
import type { PaymentStatus } from "@/lib/supabase/types";
import { derivePaymentState } from "@/lib/payments/payment-state";
import { getMessages } from "@/lib/i18n/server";
import { fmt } from "@/lib/i18n/catalog";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 50;

export default async function PaymentsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; status?: string; page?: string }>;
}) {
  const { profile } = await requireStaff();
  const { q, status, page } = await searchParams;
  const { messages: m } = await getMessages();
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
        title={m.shell.titles.payments}
        subtitle={result.total === 1 ? fmt(m.payments.countSubtitle, { count: result.total, plural: "" }) : fmt(m.payments.countSubtitle, { count: result.total, plural: "s" })}
        actions={
          // Batch 4W: recording a payment is a class-A normal operation —
          // STAFF and ADMIN both reach it (the service and the RPC gate it).
          <Link href="/financial/payments/new">
            <Button size="sm">{m.shell.recordPayment}</Button>
          </Link>
        }
      />

      <div className="flex flex-wrap items-center gap-2">
        <SearchBar defaultValue={q} placeholder={m.payments.searchPlaceholder} hiddenFields={{ status: statusFilter }} />
        <div className="flex gap-1 rounded-md border border-edge p-0.5">
          {[
            { label: m.payments.filters.all, value: "" },
            { label: m.payments.filters.active, value: "ACTIVE" },
            { label: m.payments.filters.cancelled, value: "CANCELLED" },
            { label: m.payments.filters.bounced, value: "BOUNCED" },
          ].map((f) => (
            <Link
              key={f.value}
              href={`/financial/payments?q=${encodeURIComponent(q ?? "")}&status=${f.value}`}
              className={
                "inline-flex min-h-11 min-w-11 items-center justify-center rounded px-3 py-1 text-xs font-medium filter-chip sm:min-h-7 sm:min-w-0 sm:justify-start " +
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
          <EmptyState title={m.payments.empty} />
        ) : (
          <>
            <div className="hidden overflow-x-auto lg:block">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="border-b border-edge bg-surface-muted">
                  <th className="px-3 py-2 text-left text-xs font-medium uppercase tracking-wide text-muted">{m.payments.columns.receipt}</th>
                  <th className="px-3 py-2 text-left text-xs font-medium uppercase tracking-wide text-muted max-md:hidden">{m.payments.columns.bmr}</th>
                  <th className="px-3 py-2 text-left text-xs font-medium uppercase tracking-wide text-muted max-lg:hidden">{m.payments.columns.customer}</th>
                  <th className="px-3 py-2 text-right text-xs font-medium uppercase tracking-wide text-muted">{m.payments.columns.amount}</th>
                  <th className="px-3 py-2 text-left text-xs font-medium uppercase tracking-wide text-muted max-lg:hidden">{m.payments.columns.method}</th>
                  <th className="px-3 py-2 text-left text-xs font-medium uppercase tracking-wide text-muted max-sm:hidden">{m.payments.columns.date}</th>
                  <th className="px-3 py-2 text-left text-xs font-medium uppercase tracking-wide text-muted">{m.payments.columns.status}</th>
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
                        <MethodTag method={p.method} label={m.method[p.method]} />
                      </td>
                      <td className="px-3 py-2.5 text-muted max-sm:hidden">{formatDate(p.payment_date)}</td>
                      <td className="px-3 py-2.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <StatusPill status={p.status} label={m.status[p.status]} />
                          {/* Derived state (never changes payments.status): an ACTIVE
                              payment whose BMR is no longer ACTIVE is valid but locked —
                              the DB rejects every mutation on a COMPLETED/CANCELLED BMR
                              (migration 00042). "Active" alone would wrongly imply the
                              payment is still editable. */}
                          {p.status === "ACTIVE" && ledger && ledger.bmr_status !== "ACTIVE" ? (
                            <StatusPill
                              status="FINALIZED"
                              label={m.payments.finalized}
                              tone="neutral"
                              withDot={false}
                              title={derivePaymentState(p.status, ledger.bmr_status).reason}
                            />
                          ) : null}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        <Link href={`/financial/payments/${p.id}`} className="text-xs font-medium text-muted hover:text-foreground">
                          {m.common.open}
                        </Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <ul className="divide-y divide-edge-soft lg:hidden">
            {result.rows.map((p) => {
              const ledger = ledgerMap.get(p.bmr_id);
              const refund = refundMap.get(p.id);
              const customer = ledger?.customer_id ? customerMap.get(ledger.customer_id) : undefined;
              return (
                <li key={p.id} className="px-4 py-3 sm:px-5">
                  <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1.5">
                    <Link
                      href={`/financial/payments/${p.id}`}
                      className="inline-flex min-h-[44px] min-w-0 items-center break-words font-medium leading-snug text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                    >
                      {p.receipt_number ?? "—"}
                    </Link>
                    <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                      <StatusPill status={p.status} />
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
                  </div>
                  <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2.5 sm:grid-cols-4">
                    <div className="min-w-0">
                      <dt className="font-mono text-[10px] uppercase tracking-[0.6px] text-subtle">BMR</dt>
                      <dd className="mt-0.5 break-words text-[12.5px] text-muted">
                        <Link
                          href={`/bmrs/${p.bmr_id}`}
                          className="inline-flex min-h-[44px] min-w-0 max-w-full items-center break-words text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                        >
                          BMR {ledger?.bmr_number ?? "—"}
                        </Link>
                      </dd>
                    </div>
                    <div className="min-w-0">
                      <dt className="font-mono text-[10px] uppercase tracking-[0.6px] text-subtle">Customer</dt>
                      <dd className="mt-0.5 break-words text-[12.5px] text-muted">{customer?.full_name ?? "—"}</dd>
                    </div>
                    <div className="min-w-0">
                      <dt className="font-mono text-[10px] uppercase tracking-[0.6px] text-subtle">Method</dt>
                      <dd className="mt-0.5">
                        <MethodTag method={p.method} />
                      </dd>
                    </div>
                    <div className="min-w-0">
                      <dt className="font-mono text-[10px] uppercase tracking-[0.6px] text-subtle">Date</dt>
                      <dd className="mt-0.5 break-words text-[12.5px] text-muted">{formatDate(p.payment_date)}</dd>
                    </div>
                    <div className="col-span-2 min-w-0 sm:col-span-4">
                      <dt className="font-mono text-[10px] uppercase tracking-[0.6px] text-subtle">Amount</dt>
                      <dd className="mt-0.5 flex flex-wrap items-baseline gap-x-2 gap-y-1 text-[13px] font-medium">
                        <Money value={p.amount} />
                        {refund && (refund.refunded_amount ?? 0) > 0 ? (
                          <span className="text-[11px] font-normal text-danger">
                            Net <Money value={refund.net_received} />
                          </span>
                        ) : null}
                      </dd>
                    </div>
                  </dl>
                  <div className="mt-3 flex flex-wrap items-center justify-end gap-2 border-t border-edge-soft pt-2.5">
                    <Link
                      href={`/financial/payments/${p.id}`}
                      className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-[4px] border border-edge bg-surface px-3.5 text-[12.8px] font-medium leading-none text-muted transition-colors hover:bg-surface-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent btn-transition"
                    >
                      Open
                      <Icon name="arrow" className="h-3.5 w-3.5" />
                    </Link>
                  </div>
                </li>
              );
            })}
          </ul>
          </>
        )}
        <Pagination page={result.page} pageSize={PAGE_SIZE} total={result.total} basePath={base} />
      </div>
    </div>
  );
}