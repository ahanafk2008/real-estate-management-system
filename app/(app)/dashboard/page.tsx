import Link from "next/link";
import { requireStaff } from "@/lib/server/auth";
import { listCustomers } from "@/lib/repositories/customer.repository";
import { listLedger, getLedgersByIds } from "@/lib/repositories/ledger.repository";
import { listProperties } from "@/lib/repositories/property.repository";
import { listPayments } from "@/lib/repositories/payment.repository";
import { listAuditLogs } from "@/lib/repositories/audit.repository";
import { getCustomersByIds } from "@/lib/repositories/customer.repository";
import { getProfilesByIds } from "@/lib/repositories/profile.repository";
import { Money } from "@/components/ui/money";
import { Card, CardHeader } from "@/components/ui/card";
import { StatusPill, MethodTag } from "@/components/ui/status-pill";
import { EmptyState } from "@/components/ui/feedback";
import { AttentionDot } from "@/components/ui/attention-dot";
import { PageHeader } from "@/components/ui/page-header";
import { HeroPanel, HeroCounters, HeroCounter, HeroFigure } from "@/components/dashboard/hero";
import { DistributionStrip } from "@/components/dashboard/distribution-strip";
import { LedgerTape } from "@/components/dashboard/ledger-tape";
import { formatDate, formatDateTime, titleCase } from "@/utils/format";
import { Tr, Td } from "@/components/ui/table";
import { getMessages } from "@/lib/i18n/server";
import { fmt } from "@/lib/i18n/catalog";

export const dynamic = "force-dynamic";

const PAGE = 50;
const ATTENTION_LIMIT = 6;
const RECENT_LIMIT = 8;

function periodLabel(locale: string): string {
  const d = new Date();
  // Western digits for operational dates in every locale (bn-u-nu-latn keeps
  // Bengali month names but renders the year with 0-9 digits).
  return d.toLocaleString(locale === "bn" ? "bn-u-nu-latn" : "en-US", {
    month: "long",
    year: "numeric",
  });
}

export default async function DashboardPage() {
  const { profile } = await requireStaff();
  const isAdmin = profile.role === "ADMIN";
  const { locale, messages: m } = await getMessages();

  // Batch 4Z Phase 2: the handle_new_user() trigger (migration 00075)
  // atomically provisions a company + ADMIN at signup, so a company-less
  // session should never reach the dashboard in normal operation. If it does
  // (e.g. a pre-4Z account), show a minimal message instead of the old 4Y
  // "Create my company" form (that second path is retired).
  if (!profile.company_id) {
    return (
      <div className="mx-auto w-full max-w-xl">
        <EmptyState
          variant="drawing-board"
          title={m.dashboard.noCompany.title}
          description={m.dashboard.noCompany.description}
        />
      </div>
    );
  }

  const [
    customerResult,
    bmrResult,
    propAvail,
    propBooked,
    propSold,
    ledgerResult,
    paymentsResult,
    bouncedResult,
    auditResult,
  ] = await Promise.all([
    listCustomers({ pageSize: 1 }),
    listLedger({ bmrStatus: "ACTIVE", pageSize: 1 }),
    listProperties({ status: "AVAILABLE", pageSize: 1 }),
    listProperties({ status: "BOOKED", pageSize: 1 }),
    listProperties({ status: "SOLD", pageSize: 1 }),
    listLedger({ pageSize: PAGE }),
    listPayments({ pageSize: RECENT_LIMIT }),
    listPayments({ status: "BOUNCED", pageSize: ATTENTION_LIMIT }),
    isAdmin ? listAuditLogs({ pageSize: RECENT_LIMIT }) : Promise.resolve(null),
  ]);

  const ledgerRows = ledgerResult.rows;
  const totalReceived = ledgerRows.reduce((s, r) => s + (r.total_paid ?? 0), 0);
  const outstanding = ledgerRows.reduce((s, r) => s + (r.remaining ?? 0), 0);
  const bookingPaid = ledgerRows.reduce((s, r) => s + (r.booking_money_paid ?? 0), 0);
  const installmentsPaid = ledgerRows.reduce((s, r) => s + (r.installments_paid ?? 0), 0);
  const devPayable = ledgerRows.reduce((s, r) => s + (r.dev_charges_payable ?? 0), 0);
  const devPaid = ledgerRows.reduce((s, r) => s + (r.dev_charges_paid ?? 0), 0);

  const customerIds = [
    ...new Set([
      ...ledgerRows.map((r) => r.customer_id),
    ]),
  ];
  const paymentBmrIds = Array.from(
    new Set([
      ...paymentsResult.rows.map((p) => p.bmr_id),
      ...bouncedResult.rows.map((p) => p.bmr_id),
    ])
  );

  const [customers, allLedgers, auditProfiles] = await Promise.all([
    getCustomersByIds(customerIds),
    getLedgersByIds(paymentBmrIds),
    isAdmin && auditResult
      ? getProfilesByIds(auditResult.rows.map((a) => a.actor_id).filter(Boolean) as string[])
      : Promise.resolve([]),
  ]);

  const auditActors = new Map(
    auditProfiles.map((p) => [p.id, p])
  );

  const customerMap = new Map(customers.map((c) => [c.id, c]));

  const bmrLedgerById = new Map<string, typeof allLedgers[0]>();
  for (const l of allLedgers) {
    if (l) bmrLedgerById.set(l.bmr_id!, l);
  }

  // Requires Attention: ACTIVE BMRs with remaining > 0, ordered by remaining desc.
  const attentionRows = ledgerRows
    .filter((r) => (r.remaining ?? 0) > 0 && r.bmr_status === "ACTIVE")
    .sort((a, b) => (b.remaining ?? 0) - (a.remaining ?? 0))
    .slice(0, ATTENTION_LIMIT);

  // Bounced payments, with the BMR's customer name.
  const bouncedBmrIds = Array.from(new Set(bouncedResult.rows.map((p) => p.bmr_id)));
  const bouncedLedgers = allLedgers.filter((l): l is typeof allLedgers[0] => Boolean(l) && bouncedBmrIds.includes(l.bmr_id!));
  const customerByBmr = new Map(
    bouncedLedgers.map((l) => [l.bmr_id!, customerMap.get(l.customer_id!)?.full_name ?? "—"])
  );

  // BMR numbers are exact text identifiers (leading zeros are meaningful), so
  // order them with numeric collation instead of subtraction.
  const recentBmrs = [...ledgerRows]
    .sort((a, b) =>
      (b.bmr_number ?? "").localeCompare(a.bmr_number ?? "", undefined, { numeric: true })
    )
    .slice(0, RECENT_LIMIT);

  const totalPlots = propAvail.total + propBooked.total + propSold.total;

  return (
    <div className="space-y-6">
      {/* Page heading (single h1 for the document outline) */}
      <PageHeader title={m.dashboard.title} />

      {/* Hero */}
      <HeroPanel>
        <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between lg:gap-6">
          <div className="min-w-0 flex-1">
            <p className="font-mono text-[10px] uppercase tracking-[1.3px] text-subtle">
              {m.dashboard.portfolioPulse} — {periodLabel(locale)}
            </p>
            <HeroFigure
              value={<Money value={totalReceived} currency={false} className="text-[32px] min-[360px]:text-[40px] sm:text-[52px]" />}
              caption={m.dashboard.heroCaption}
            />
          </div>
          <div className="lg:max-w-[400px] lg:flex-1">
            <HeroCounters>
              <HeroCounter label={m.dashboard.counters.customers} value={customerResult.total} />
              <HeroCounter label={m.dashboard.counters.activeBmrs} value={bmrResult.total} />
              <HeroCounter label={m.dashboard.counters.properties} value={totalPlots} className="col-span-2 min-[420px]:col-span-1" />
            </HeroCounters>
          </div>
        </div>
      </HeroPanel>

      {/* Distribution + Ledger tape */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-5">
        <div className="lg:col-span-2">
          <DistributionStrip
            heading={m.dashboard.distribution.compositionTitle}
            totalLabel={m.dashboard.distribution.plotsTotal}
            items={[
              { label: m.dashboard.distribution.available, value: propAvail.total, tone: "available" },
              { label: m.dashboard.distribution.booked, value: propBooked.total, tone: "booked" },
              { label: m.dashboard.distribution.sold, value: propSold.total, tone: "sold" },
            ]}
            total={totalPlots}
          />
        </div>
        <div className="lg:col-span-3">
          <LedgerTape
            items={[
              { label: m.dashboard.ledgerTape.outstanding, value: outstanding, tone: outstanding > 0 ? "brick" : "default" },
              { label: m.dashboard.ledgerTape.bookingMoneyPaid, value: bookingPaid, tone: "positive" },
              { label: m.dashboard.ledgerTape.installmentsPaid, value: installmentsPaid, tone: "positive" },
              { label: m.dashboard.ledgerTape.devChargesPayable, value: devPayable - devPaid, tone: "default" },
            ]}
          />
        </div>
      </div>

      {/* Lower grid */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[0.86fr_1.14fr]">
        {/* Requires Attention */}
        <Card>
          <CardHeader
            eyebrow={m.dashboard.attention.eyebrow}
            title={m.dashboard.attention.title}
            description={m.dashboard.attention.description}
            actions={
              <Link href="/bmrs?status=ACTIVE" className="inline-flex min-h-11 items-center px-1 py-1.5 text-[12.5px] font-medium text-muted hover:text-foreground sm:min-h-0">
                {m.dashboard.attention.allBmrs}
              </Link>
            }
          />
          {attentionRows.length === 0 && bouncedResult.rows.length === 0 ? (
            <EmptyState
              title={m.dashboard.attention.emptyTitle}
              description={m.dashboard.attention.emptyDescription}
            />
          ) : (
            <ul className="divide-y divide-edge-soft">
              {attentionRows.map((r) => {
                const customer = customerMap.get(r.customer_id!);
                return (
                  <li key={r.bmr_id} className="flex items-start gap-3 px-4 py-3 sm:px-5">
                    <AttentionDot tone="brick" />
                    <div className="min-w-0 flex-1">
                      <Link
                        href={`/bmrs/${r.bmr_id}`}
                        className="-my-1.5 block min-h-11 break-words py-1.5 font-serif text-[15.5px] text-foreground hover:underline sm:min-h-0"
                      >
                        {customer?.full_name ?? "—"}
                      </Link>
                      <p className="mt-0.5 truncate text-[12.5px] text-muted">
                        BMR {r.bmr_number} · {customer?.phone ?? "—"}
                      </p>
                    </div>
                    <div className="min-w-[88px] shrink-0 text-right sm:w-auto">
                      <Money value={r.remaining} tone="brick" className="text-[14px] font-medium" />
                      <p className="mt-0.5 font-mono text-[10.5px] text-subtle">
                        {m.dashboard.attention.outstanding}
                      </p>
                    </div>
                  </li>
                );
              })}
              {bouncedResult.rows.slice(0, 3).map((p) => (
                <li key={p.id} className="flex items-start gap-3 px-4 py-3 sm:px-5">
                  <AttentionDot tone="gold" />
                  <div className="min-w-0 flex-1">
                    <Link
                      href={`/financial/payments/${p.id}`}
                      className="-my-1.5 block min-h-11 break-words py-1.5 font-serif text-[15.5px] text-foreground hover:underline sm:min-h-0"
                    >
                      {m.dashboard.attention.bouncedPayment}
                    </Link>
                    <p className="mt-0.5 truncate text-[12.5px] text-muted">
                      {customerByBmr.get(p.bmr_id) ?? "—"} · {m.method[p.method] ?? titleCase(p.method)} · {formatDate(p.payment_date)}
                    </p>
                  </div>
                  <div className="min-w-[88px] shrink-0 text-right sm:w-auto">
                    <Money value={p.amount} tone="brick" className="text-[14px] font-medium" />
                      <p className="ml-auto mt-0.5 w-[88px] truncate font-mono text-[10.5px] text-subtle">
                      {p.bounce_reason ?? m.dashboard.attention.bounced}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>

        {/* Right column: Recent payments + Recent BMRs */}
        <div className="space-y-4">
          <Card>
            <CardHeader
              eyebrow={m.dashboard.recentPayments.eyebrow}
              title={m.dashboard.recentPayments.title}
              actions={
                <Link href="/financial/payments" className="inline-flex min-h-11 items-center px-1 py-1.5 text-[12.5px] font-medium text-muted hover:text-foreground sm:min-h-0">
                  {m.dashboard.recentPayments.allPayments}
                </Link>
              }
            />
            {paymentsResult.rows.length === 0 ? (
              <EmptyState title={m.dashboard.recentPayments.empty} />
            ) : (
              <>
                {/* Mobile: stacked payment cards */}
                <ul className="divide-y divide-edge-soft sm:hidden">
                  {paymentsResult.rows.map((p) => {
                    const l = bmrLedgerById.get(p.bmr_id);
                    const customer = l ? customerMap.get(l.customer_id!) : undefined;
                    return (
                      <li key={p.id} className="px-4 py-3 sm:px-5">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                              <Link
                                href={`/bmrs/${p.bmr_id}`}
                                className="inline-flex min-h-11 shrink-0 items-center -my-1 py-1 font-mono text-[12.5px] text-foreground hover:underline sm:min-h-0"
                              >
                                BMR {l?.bmr_number ?? "—"}
                              </Link>
                              <MethodTag method={p.method} label={m.method[p.method]} />
                            </div>
                            <p className="mt-1 truncate text-[13px] text-foreground">
                              {customer?.full_name ?? "—"}
                            </p>
                          </div>
                          <div className="shrink-0 text-right">
                            <Money value={p.amount} className="text-[13.5px] font-medium" />
                            <p className="mt-0.5 font-mono text-[10.5px] text-subtle">
                              {formatDate(p.payment_date)}
                            </p>
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>
                {/* sm and up: table */}
                <div className="hidden overflow-x-auto sm:block">
                  <table className="w-full">
                  <thead>
                    <tr className="border-b border-edge-soft">
                      <th className="px-4 py-2 text-left font-mono text-[10.5px] font-medium uppercase tracking-[0.6px] text-subtle sm:px-5">{m.dashboard.recentPayments.columns.bmr}</th>
                      <th className="px-3 py-2 text-left font-mono text-[10.5px] font-medium uppercase tracking-[0.6px] text-subtle">{m.dashboard.recentPayments.columns.customer}</th>
                      <th className="px-3 py-2 text-left font-mono text-[10.5px] font-medium uppercase tracking-[0.6px] text-subtle">{m.dashboard.recentPayments.columns.method}</th>
                      <th className="px-3 py-2 text-right font-mono text-[10.5px] font-medium uppercase tracking-[0.6px] text-subtle">{m.dashboard.recentPayments.columns.amount}</th>
                      <th className="px-3 py-2 text-right font-mono text-[10.5px] font-medium uppercase tracking-[0.6px] text-subtle">{m.dashboard.recentPayments.columns.date}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {paymentsResult.rows.map((p) => {
                      const l = bmrLedgerById.get(p.bmr_id);
                      const customer = l ? customerMap.get(l.customer_id!) : undefined;
                      return (
                        <Tr key={p.id} className="hover:bg-surface-muted">
                          <Td className="px-4 sm:px-5">
                            <Link href={`/bmrs/${p.bmr_id}`} className="font-mono text-[12.5px] text-foreground hover:underline">
                              BMR {l?.bmr_number ?? "—"}
                            </Link>
                          </Td>
                          <Td className="text-foreground">
                            <span className="line-clamp-1">{customer?.full_name ?? "—"}</span>
                          </Td>
                          <Td>
                            <MethodTag method={p.method} label={m.method[p.method]} />
                          </Td>
                          <Td align="right">
                            <Money value={p.amount} className="text-[12.9px] font-medium" />
                          </Td>
                          <Td align="right" className="font-mono text-[12px] text-muted">
                            {formatDate(p.payment_date)}
                          </Td>
                        </Tr>
                      );
                    })}
                  </tbody>
                </table>
                </div>
              </>
            )}
          </Card>

          <Card>
            <CardHeader
              eyebrow={m.dashboard.recentBmrs.eyebrow}
              title={m.dashboard.recentBmrs.title}
              actions={
                <Link href="/bmrs" className="inline-flex min-h-11 items-center px-1 py-1.5 text-[12.5px] font-medium text-muted hover:text-foreground sm:min-h-0">
                  {m.dashboard.recentBmrs.allBmrs}
                </Link>
              }
            />
            {recentBmrs.length === 0 ? (
              <EmptyState title={m.dashboard.recentBmrs.empty} />
            ) : (
              <ul className="divide-y divide-edge-soft">
                {recentBmrs.map((r) => {
                  const customer = customerMap.get(r.customer_id!);
                  return (
                    <li key={r.bmr_id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 sm:flex-nowrap sm:px-5">
                      <Link href={`/bmrs/${r.bmr_id}`} className="flex min-h-11 min-w-0 flex-1 items-baseline gap-2 -my-2 py-2 sm:min-h-0">
                        <span className="shrink-0 font-mono text-[12.5px] text-foreground hover:underline">
                          BMR {r.bmr_number}
                        </span>
                        <span className="truncate text-[13px] text-foreground">
                          {customer?.full_name ?? "—"}
                        </span>
                      </Link>
                      <div className="hidden shrink-0 text-right sm:block">
                        <Money value={r.remaining} className="text-[12.9px] font-medium" />
                        <p className="font-mono text-[10px] uppercase tracking-[0.6px] text-subtle">{m.dashboard.recentBmrs.balance}</p>
                      </div>
                      <StatusPill status={r.bmr_status ?? "ACTIVE"} label={m.status[r.bmr_status ?? ""]} className="shrink-0" />
                      {/* Mobile: balance on its own row so name/status/amount never collide */}
                      <div className="w-full text-right sm:hidden">
                        <Money value={r.remaining} className="text-[12.9px] font-medium" />
                        <span className="ml-1.5 font-mono text-[10px] uppercase tracking-[0.6px] text-subtle">
                          {m.dashboard.recentBmrs.balance}
                        </span>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
        </div>
      </div>

      {/* Activity (admin only) */}
      {isAdmin && auditResult && auditResult.rows.length > 0 ? (
        <Card>
          <CardHeader
            eyebrow={m.dashboard.audit.eyebrow}
            title={m.dashboard.audit.title}
            actions={
              <Link href="/audit-logs" className="inline-flex min-h-11 items-center px-1 py-1.5 text-[12.5px] font-medium text-muted hover:text-foreground sm:min-h-0">
                {m.dashboard.audit.allActivity}
              </Link>
            }
          />
          <ul className="divide-y divide-edge-soft">
            {auditResult.rows.map((a) => {
              const actor = auditActors?.get(a.actor_id ?? "");
              return (
                <li key={a.id} className="flex items-start gap-3 px-4 py-2.5 sm:px-5">
                  <AttentionDot tone="gold" className="!h-2 !w-2" />
                  <div className="min-w-0 flex-1">
                    <p className="text-[13px] font-medium text-foreground">
                      {titleCase(a.action)}
                    </p>
                    <p className="mt-0.5 truncate text-[12.5px] text-muted">
                      {a.summary ?? `${a.entity_type} · ${a.entity_id}`}
                    </p>
                    {/* Mobile: actor + timestamp on their own wrapping row */}
                    <div className="mt-1 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 sm:hidden">
                      <p className="text-[12.5px] text-foreground">{actor?.full_name ?? m.dashboard.audit.system}</p>
                      <p className="font-mono text-[10.5px] text-subtle">{formatDateTime(a.created_at)}</p>
                    </div>
                  </div>
                  <div className="hidden shrink-0 text-right sm:block">
                    <p className="text-[12.5px] text-foreground">{actor?.full_name ?? m.dashboard.audit.system}</p>
                    <p className="font-mono text-[10.5px] text-subtle">{formatDateTime(a.created_at)}</p>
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
