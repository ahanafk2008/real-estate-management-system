import Link from "next/link";
import { requireStaff } from "@/lib/server/auth";
import { listCustomers } from "@/lib/repositories/customer.repository";
import { listLedger, getLedger } from "@/lib/repositories/ledger.repository";
import { listProperties } from "@/lib/repositories/property.repository";
import { listPayments } from "@/lib/repositories/payment.repository";
import { listAuditLogs } from "@/lib/repositories/audit.repository";
import { getCustomersByIds } from "@/lib/repositories/customer.repository";
import { getProfilesByIds } from "@/lib/repositories/profile.repository";
import { Money } from "@/components/ui/money";
import { Stat, Card, CardHeader } from "@/components/ui/card";
import { StatusBadge } from "@/components/ui/badge";
import { PageHeader } from "@/components/ui/page-header";
import { EmptyState } from "@/components/ui/feedback";
import { formatDate, titleCase } from "@/utils/format";

export const dynamic = "force-dynamic";

const PAGE = 200;

export default async function DashboardPage() {
  const { profile } = await requireStaff();
  const isAdmin = profile.role === "ADMIN";

  const [customerResult, bmrResult, propAvail, propBooked, propSold, ledgerResult, paymentsResult, auditResult] =
    await Promise.all([
      listCustomers({ pageSize: 1 }),
      listLedger({ bmrStatus: "ACTIVE", pageSize: 1 }),
      listProperties({ status: "AVAILABLE", pageSize: 1 }),
      listProperties({ status: "BOOKED", pageSize: 1 }),
      listProperties({ status: "SOLD", pageSize: 1 }),
      listLedger({ pageSize: PAGE }),
      listPayments({ pageSize: 8 }),
      isAdmin ? listAuditLogs({ pageSize: 8 }) : Promise.resolve(null),
    ]);

  const rows = ledgerResult.rows;
  const totalReceived = rows.reduce((s, r) => s + r.total_paid, 0);
  const outstanding = rows.reduce((s, r) => s + r.remaining, 0);
  const devCharges = rows.reduce((s, r) => s + r.dev_charges_payable, 0);

  const paymentBmrIds = paymentsResult.rows.map((p) => p.bmr_id);
  const ledgers = await Promise.all(paymentBmrIds.map((id) => getLedger(id)));
  const allCustomerIds = [
    ...new Set([
      ...ledgers.filter(Boolean).map((l) => l!.customer_id),
      ...rows.map((r) => r.customer_id),
    ]),
  ];
  const customerList = await getCustomersByIds(allCustomerIds);
  const customerMap = new Map(customerList.map((c) => [c.id, c]));

  const auditActors =
    isAdmin && auditResult
      ? new Map(
          (await getProfilesByIds(auditResult.rows.map((a) => a.actor_id).filter(Boolean) as string[])).map(
            (p) => [p.id, p]
          )
        )
      : null;

  const recentBmrs = [...rows].sort((a, b) => b.bmr_number - a.bmr_number).slice(0, 8);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Dashboard"
        subtitle={`Signed in as ${profile.full_name} · ${isAdmin ? "Administrator" : "Staff"}`}
      />

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4">
        <Stat label="Customers" value={customerResult.total} />
        <Stat label="Active BMRs" value={bmrResult.total} />
        <Stat label="Properties" value={propAvail.total + propBooked.total + propSold.total} />
        <Stat label="Available Plots" value={propAvail.total} tone="info" />
        <Stat label="Booked Plots" value={propBooked.total} tone="warning" />
        <Stat label="Sold Plots" value={propSold.total} tone="positive" />
        <Stat label="Total Received" value={<Money value={totalReceived} />} tone="positive" />
        <Stat label="Outstanding Balance" value={<Money value={outstanding} />} tone="warning" />
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Stat label="Booking Money Paid" value={<Money value={rows.reduce((s, r) => s + r.booking_money_paid, 0)} />} />
        <Stat label="Installments Paid" value={<Money value={rows.reduce((s, r) => s + r.installments_paid, 0)} />} />
        <Stat label="Dev Charges Payable" value={<Money value={devCharges} />} />
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader
            title="Recent Payments"
            actions={<Link href="/financial/payments" className="text-xs font-medium text-muted hover:text-foreground">View all</Link>}
          />
          {paymentsResult.rows.length === 0 ? (
            <EmptyState title="No payments yet" />
          ) : (
            <ul className="divide-y divide-edge">
              {paymentsResult.rows.map((p) => {
                const l = ledgers[paymentsResult.rows.indexOf(p)];
                const customer = customerMap.get(l?.customer_id ?? "");
                return (
                  <li key={p.id} className="flex items-center gap-3 px-4 py-2.5 text-sm">
                    <div className="min-w-0 flex-1">
                      <Link href={`/financial/payments/${p.id}`} className="font-medium text-foreground hover:underline">
                        {p.receipt_number ?? "—"}
                      </Link>
                      <p className="truncate text-xs text-muted">
                        BMR {l?.bmr_number ?? "—"} · {customer?.full_name ?? "—"}
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="font-semibold tabular-nums text-foreground">
                        <Money value={p.amount} />
                      </p>
                      <p className="text-xs text-muted">
                        {titleCase(p.method)} · {formatDate(p.payment_date)}
                      </p>
                    </div>
                    <StatusBadge status={p.status} />
                  </li>
                );
              })}
            </ul>
          )}
        </Card>

        <Card>
          <CardHeader
            title="Recent BMRs"
            actions={<Link href="/bmrs" className="text-xs font-medium text-muted hover:text-foreground">View all</Link>}
          />
          {recentBmrs.length === 0 ? (
            <EmptyState title="No BMR accounts yet" />
          ) : (
            <ul className="divide-y divide-edge">
              {recentBmrs.map((r) => {
                const customer = customerMap.get(r.customer_id);
                return (
                  <li key={r.bmr_id} className="flex items-center gap-3 px-4 py-2.5 text-sm">
                    <Link href={`/bmrs/${r.bmr_id}`} className="min-w-0 flex-1">
                      <span className="font-semibold text-foreground hover:underline">BMR {r.bmr_number}</span>
                      <p className="truncate text-xs text-muted">{customer?.full_name ?? "—"}</p>
                    </Link>
                    <div className="text-right">
                      <p className="text-xs text-muted">Balance</p>
                      <p className="font-semibold tabular-nums text-foreground">
                        <Money value={r.remaining} />
                      </p>
                    </div>
                    <StatusBadge status={r.bmr_status} />
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      </div>

      {isAdmin && auditResult && auditResult.rows.length > 0 ? (
        <Card>
          <CardHeader
            title="Recent Activity"
            actions={<Link href="/audit-logs" className="text-xs font-medium text-muted hover:text-foreground">View all</Link>}
          />
          <ul className="divide-y divide-edge">
            {auditResult.rows.map((a) => {
              const actor = auditActors?.get(a.actor_id ?? "");
              return (
                <li key={a.id} className="flex items-center gap-3 px-4 py-2.5 text-sm">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium text-foreground">{titleCase(a.action)}</p>
                    <p className="truncate text-xs text-muted">
                      {a.summary ?? `${a.entity_type} · ${a.entity_id}`}
                    </p>
                  </div>
                  <div className="text-right text-xs text-muted">
                    <p className="font-medium text-foreground">{actor?.full_name ?? "System"}</p>
                    <p>{formatDate(a.created_at)}</p>
                  </div>
                </li>
              );
            })}
          </ul>
        </Card>
      ) : null}
    </div>
  );
}