import { Card, CardHeader } from "@/components/ui/card";
import { Money } from "@/components/ui/money";
import { StatusPill } from "@/components/ui/status-pill";
import { MethodTag } from "@/components/ui/status-pill";
import { EmptyState } from "@/components/ui/feedback";
import { AttentionDot } from "@/components/ui/attention-dot";
import { Tr, Td } from "@/components/ui/table";
import { cn, formatDate, formatDateTime, titleCase } from "@/utils/format";
import { formatTaka } from "@/utils/format";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import type { LedgerRow } from "@/lib/repositories/ledger.repository";
import type { BmrRow, BmrPropertyRow } from "@/lib/repositories/bmr.repository";
import { hasPendingSchedule, PENDING_SCHEDULE_LABEL } from "@/lib/bmr/schedule";
import type { DevChargeRow } from "@/lib/repositories/devCharge.repository";
import type { RegistrationChargeRow } from "@/lib/repositories/registrationCharge.repository";
import {
  registrationChargeTypeLabel,
  registrationChargeOutstanding,
} from "@/lib/registrations/display";
import {
  RegistrationChargesTable,
  type RegistrationChargeTableRowData,
} from "@/components/registration/registration-charges-table";
import type { InstallmentDisplayRow, InstallmentDisplayState } from "@/lib/installments/display";
import { EditFinancialsButton } from "./edit-financials-button";
import { DevChargeEditButton } from "./dev-charge-edit";
import { RegistrationChargeAddButton } from "@/components/registration/add-button";
import { RegistrationChargeEditButton } from "@/components/registration/edit-button";
import { RecordPaymentButton } from "./record-payment-button";
import { BmrRefundButton, type BmrRefundablePayment } from "./refund-button";
import type { RefundRow } from "@/lib/repositories/refund.repository";
import type { OwnershipHistoryRow } from "@/lib/repositories/ownership.repository";
import type { BmrDocumentRow } from "@/lib/repositories/document.repository";
import type { LandRegistrationRow } from "@/lib/repositories/landRegistration.repository";
import type { AuditLogRow } from "@/lib/repositories/audit.repository";
import type { PaymentRow } from "@/lib/repositories/payment.repository";
import type { ProfileRow } from "@/lib/repositories/profile.repository";
import type { PropertyRow } from "@/lib/repositories/property.repository";
import type { BmrRefundSummary } from "@/lib/repositories/refund.repository";
import { BmrDocumentButton } from "./document-button";
import { DevChargeAddButton } from "./dev-charge-button";
import { DocumentRemoveButton } from "@/components/lifecycle/remove-button";
import { LinkPropertyButton } from "./link-property-button";

function Amount({ value, tone = "default" }: { value: number; tone?: "default" | "positive" | "muted" | "brick" }) {
  return <Money value={value} tone={tone} className="text-[12.9px] font-medium" />;
}

function KVGrid({ items }: { items: { label: string; value: React.ReactNode }[] }) {
  return (
    <dl className="grid grid-cols-1 sm:grid-cols-2">
      {items.map((it, idx) => (
        <div
          key={it.label}
          className={cn(
            "flex items-center justify-between gap-3 px-4 py-2.5 sm:px-5",
            idx % 2 === 0 && "sm:border-r",
            idx < items.length - 2 && "border-b sm:border-b-0",
            "border-edge-soft"
          )}
        >
          <dt className="font-mono text-[10.5px] uppercase tracking-[0.6px] text-subtle">
            {it.label}
          </dt>
          <dd className="text-right text-[13px] text-foreground">{it.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function OverviewTab({
  ledger,
  bmr,
  links,
  propertyMap,
  refundSummary,
  customer,
  canOperate,
}: {
  ledger: LedgerRow;
  bmr: BmrRow;
  links: BmrPropertyRow[];
  propertyMap: Map<string, PropertyRow>;
  refundSummary: BmrRefundSummary | null;
  customer?: { full_name?: string | null; phone?: string | null } | null;
  /** Class A: editing operational financial data is a normal company operation. */
  canOperate?: boolean;
}) {
  const sections: { label: string; payable: number; paid: number }[] = [
    { label: "Booking Money", payable: ledger.booking_money_payable, paid: ledger.booking_money_paid },
    { label: "Installments", payable: ledger.installments_payable, paid: ledger.installments_paid },
    { label: "Development Charges", payable: ledger.dev_charges_payable, paid: ledger.dev_charges_paid },
    { label: "Registration Charges", payable: ledger.reg_charges_payable, paid: ledger.reg_charges_paid },
  ];
  const currentLink = links.find((l) => l.status === "ACTIVE") ?? links[0];
  const currentProperty = currentLink ? propertyMap.get(currentLink.property_id) : undefined;
  const progress =
    (ledger.total_payable ?? 0) > 0
      ? Math.min(100, Math.round(((ledger.total_paid ?? 0) / (ledger.total_payable ?? 1)) * 100))
      : 0;
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader eyebrow="Account" title="Overview" />
        <KVGrid
          items={[
            { label: "Customer", value: customer?.full_name ?? "—" },
            { label: "Status", value: <StatusPill status={bmr.status} /> },
            { label: "Linked property", value: currentProperty ? (
              <Link href={`/properties/${currentProperty.id}`} className="text-foreground hover:underline">
                Plot {currentProperty.plot_number}
              </Link>
            ) : "—" },
            { label: "Opened", value: formatDate(bmr.generated_at) },
            { label: "Installment plan", value: hasPendingSchedule(bmr) ? (
              <span className="text-[12.5px] text-gold">{PENDING_SCHEDULE_LABEL}</span>
            ) : (
              <span className="font-mono text-[12.5px]">
                {bmr.installment_count} × <Amount value={bmr.installment_amount ?? 0} />
              </span>
            ) },
            { label: "Refunded", value: <Amount value={refundSummary?.refunded_amount ?? 0} tone="muted" /> },
          ]}
        />
      </Card>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader
            eyebrow="Ledger"
            title="Financial breakdown"
            actions={canOperate ? <EditFinancialsButton ledger={ledger} bmr={bmr} /> : null}
          />
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="border-b border-edge-soft">
                  <th className="px-4 py-2 text-left font-mono text-[10.5px] font-medium uppercase tracking-[0.6px] text-subtle sm:px-5">Section</th>
                  <th className="px-3 py-2 text-right font-mono text-[10.5px] font-medium uppercase tracking-[0.6px] text-subtle">Payable</th>
                  <th className="px-3 py-2 text-right font-mono text-[10.5px] font-medium uppercase tracking-[0.6px] text-subtle">Paid</th>
                </tr>
              </thead>
              <tbody>
                {sections.map((s) => (
                  <tr key={s.label} className="border-b border-edge-soft/70 last:border-b-0">
                    <td className="px-4 py-2.5 text-[13px] text-foreground sm:px-5">{s.label}</td>
                    <td className="px-3 py-2.5 text-right"><Amount value={s.payable} tone="muted" /></td>
                    <td className="px-3 py-2.5 text-right"><Amount value={s.paid} tone="positive" /></td>
                  </tr>
                ))}
                <tr className="bg-surface-muted">
                  <td className="px-4 py-2.5 text-[13px] font-medium text-foreground sm:px-5">Total</td>
                  <td className="px-3 py-2.5 text-right"><Amount value={ledger.total_payable} /></td>
                  <td className="px-3 py-2.5 text-right"><Amount value={ledger.total_paid} tone="positive" /></td>
                </tr>
              </tbody>
            </table>
          </div>
          <div className="border-t border-edge-soft px-4 py-3 sm:px-5">
            <div className="flex items-center justify-between">
              <p className="font-mono text-[9.5px] uppercase tracking-[1.3px] text-subtle">
                Payment progress
              </p>
              <p className="font-mono text-[11px] text-muted">{progress}%</p>
            </div>
            <div className="mt-1.5 h-[7px] w-full overflow-hidden rounded-full bg-surface-muted">
              <div
                className="h-full rounded-full bg-accent-strong"
                style={{ width: `${progress}%` }}
              />
            </div>
          </div>
        </Card>

        <div className="space-y-4">
          <Card>
            <CardHeader
              eyebrow="Inventory"
              title={`Plots (${links.length})`}
              description="Linked properties"
            />
            {links.length === 0 ? (
              <EmptyState title="No plots linked" />
            ) : (
              <ul className="divide-y divide-edge-soft">
                {links.map((l) => {
                  const property = propertyMap.get(l.property_id);
                  return (
                    <li key={l.id} className="flex items-center justify-between gap-2 px-4 py-2.5 sm:px-5">
                      <div className="min-w-0">
                        <Link
                          href={`/properties/${l.property_id}`}
                          className="font-serif text-[15px] text-foreground hover:underline"
                        >
                          Plot {property?.plot_number ?? "—"}
                        </Link>
                        <p className="mt-0.5 font-mono text-[11px] text-subtle">
                          Booking money{" "}
                          {l.booking_money_amount === null ? (
                            <span className="text-subtle">not allocated</span>
                          ) : (
                            <Amount value={l.booking_money_amount} tone="muted" />
                          )}{" "}
                          · received <Amount value={l.booking_money_received} tone="positive" />
                        </p>
                      </div>
                      <StatusPill status={l.status} />
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>

          {(ledger.remaining ?? 0) > 0 ? (
            <Card>
              <CardHeader eyebrow="Attention" title="Outstanding" />
              <div className="flex items-start gap-3 px-4 py-3 sm:px-5">
                <AttentionDot tone="brick" />
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] text-foreground">
                    <Amount value={ledger.remaining} tone="brick" /> outstanding on this file.
                  </p>
                  <p className="mt-0.5 text-[12.5px] text-muted">
                    Use the Payments tab to record a new payment against this BMR.
                  </p>
                </div>
              </div>
            </Card>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export function PropertiesTab({
  links,
  propertyMap,
  bmrId,
  bmrStatus,
  ledger,
  canOperate,
}: {
  links: BmrPropertyRow[];
  propertyMap: Map<string, PropertyRow>;
  bmrId: string;
  bmrStatus: BmrRow["status"];
  ledger: LedgerRow;
  /** Class A: linking a plot is a normal company operation. */
  canOperate: boolean;
}) {
  const canLink = canOperate && bmrStatus === "ACTIVE";
  return (
    <Card>
      <CardHeader
        eyebrow="Inventory"
        title="Properties"
        description="Plots linked to this BMR"
        actions={canLink ? <LinkPropertyButton bmrId={bmrId} /> : null}
      />
      {links.length === 0 ? (
        <EmptyState title="No plots linked to this BMR" />
      ) : (
        <div className="overflow-x-auto">
          {ledger.booking_money_model === "ACCOUNT" ? (
            <p className="border-b border-edge-soft px-4 py-2.5 text-[12.5px] text-muted sm:px-5">
              Account booking money{" "}
              <Amount value={ledger.booking_money_account_amount ?? 0} tone="muted" /> · allocated{" "}
              <Amount value={ledger.booking_money_allocated} /> · unallocated{" "}
              <Amount
                value={ledger.booking_money_unallocated}
                tone={ledger.booking_money_unallocated > 0 ? "brick" : "positive"}
              />
            </p>
          ) : null}
          <table className="w-full">
            <thead>
              <tr className="border-b border-edge-soft">
                <th className="px-4 py-2 text-left font-mono text-[10.5px] font-medium uppercase tracking-[0.6px] text-subtle sm:px-5">Plot</th>
                <th className="px-3 py-2 text-left font-mono text-[10.5px] font-medium uppercase tracking-[0.6px] text-subtle">Booking Date</th>
                <th className="px-3 py-2 text-right font-mono text-[10.5px] font-medium uppercase tracking-[0.6px] text-subtle">Booking Money</th>
                <th className="px-3 py-2 text-right font-mono text-[10.5px] font-medium uppercase tracking-[0.6px] text-subtle">Received</th>
                <th className="px-3 py-2 text-right font-mono text-[10.5px] font-medium uppercase tracking-[0.6px] text-subtle">Remaining</th>
                <th className="px-3 py-2 text-left font-mono text-[10.5px] font-medium uppercase tracking-[0.6px] text-subtle">Status</th>
              </tr>
            </thead>
            <tbody>
              {links.map((l) => {
                const property = propertyMap.get(l.property_id);
                return (
                  <Tr key={l.id}>
                    <Td className="px-4 sm:px-5">
                      <Link href={`/properties/${l.property_id}`} className="text-foreground hover:underline">
                        Plot {property?.plot_number ?? "—"}
                      </Link>
                    </Td>
                    <Td className="font-mono text-[12.5px] text-muted">{formatDate(l.booking_date)}</Td>
                    <Td align="right">
                      {l.booking_money_amount === null ? (
                        <span className="font-mono text-[12.9px] text-subtle">Not allocated</span>
                      ) : (
                        <Amount value={l.booking_money_amount} tone="muted" />
                      )}
                    </Td>
                    <Td align="right"><Amount value={l.booking_money_received} tone="positive" /></Td>
                    <Td align="right">
                      {l.booking_money_amount === null ? (
                        <span className="font-mono text-[12.9px] text-subtle">—</span>
                      ) : (
                        <Amount value={l.booking_money_amount - l.booking_money_received} />
                      )}
                    </Td>
                    <Td><StatusPill status={l.status} /></Td>
                  </Tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

export function FinancialTab({
  ledger,
  bmr,
  refundSummary,
  registrationCharges,
  canOperate,
}: {
  ledger: LedgerRow;
  bmr: BmrRow;
  refundSummary: BmrRefundSummary | null;
  registrationCharges: RegistrationChargeRow[];
  links: BmrPropertyRow[];
  /** Class A: financial corrections, charges and payments are normal operations. */
  canOperate: boolean;
}) {
  const rows: { label: string; meta?: React.ReactNode; amount: React.ReactNode; tone: "default" | "positive" | "muted" | "brick" }[] = [
    {
      label: "Booking money",
      meta: "Receivable at signing",
      amount: <Amount value={ledger.booking_money_payable} />,
      tone: "muted",
    },
    {
      label: "Booking money paid",
      meta: "Allocated to booking money",
      amount: <Amount value={ledger.booking_money_paid} tone="positive" />,
      tone: "positive",
    },
    {
      label: "Installments payable",
      meta: hasPendingSchedule(bmr)
        ? PENDING_SCHEDULE_LABEL
        : `${bmr.installment_count} installments × ${bmr.installment_amount}`,
      amount: <Amount value={ledger.installments_payable} />,
      tone: "muted",
    },
    {
      label: "Installments paid",
      meta: "Allocated to installment schedule",
      amount: <Amount value={ledger.installments_paid} tone="positive" />,
      tone: "positive",
    },
    {
      label: "Development charges payable",
      meta: "As raised",
      amount: <Amount value={ledger.dev_charges_payable} />,
      tone: "muted",
    },
    {
      label: "Development charges paid",
      meta: "Allocated",
      amount: <Amount value={ledger.dev_charges_paid} tone="positive" />,
      tone: "positive",
    },
    {
      label: "Registration charges payable",
      meta: "As raised",
      amount: <Amount value={ledger.reg_charges_payable} />,
      tone: "muted",
    },
    {
      label: "Registration charges paid",
      meta: "Allocated (REG_CHARGE)",
      amount: <Amount value={ledger.reg_charges_paid} tone="positive" />,
      tone: "positive",
    },
    ...(refundSummary && (refundSummary.refunded_amount ?? 0) > 0
      ? [
          {
            label: "Refunded",
            meta: "On this file",
            amount: <Amount value={refundSummary.refunded_amount ?? 0} tone="brick" />,
            tone: "brick" as const,
          },
        ]
      : []),
    {
      label: "Outstanding",
      meta: "Net payable remaining",
      amount: <Amount value={ledger.remaining} tone={(ledger.remaining ?? 0) > 0 ? "brick" : "positive"} />,
      tone: (ledger.remaining ?? 0) > 0 ? "brick" : "positive",
    },
  ];
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader
          eyebrow="Ledger"
          title="Financial"
          description="Authoritative breakdown from the ledger view"
          actions={canOperate ? <EditFinancialsButton ledger={ledger} bmr={bmr} /> : null}
        />
        <ul className="divide-y divide-edge-soft">
          {rows.map((r) => (
            <li key={r.label} className="flex items-center justify-between gap-3 px-4 py-2.5 sm:px-5">
              <div className="min-w-0">
                <p className="text-[13px] text-foreground">{r.label}</p>
                {r.meta ? <p className="font-mono text-[10.5px] text-subtle">{r.meta}</p> : null}
              </div>
              <div className="shrink-0">{r.amount}</div>
            </li>
          ))}
        </ul>
      </Card>

      <Card>
        <CardHeader
          eyebrow="Charges"
          title="Registration Charges"
          description={`${registrationCharges.filter((c) => c.status !== "CANCELLED").length} charges`}
          actions={canOperate ? <RegistrationChargeAddButton bmrId={bmr.id} /> : null}
        />
        {registrationCharges.length === 0 ? (
          <EmptyState title="No registration charges" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="border-b border-edge-soft">
                  <th className="px-4 py-2 text-left font-mono text-[10.5px] font-medium uppercase tracking-[0.6px] text-subtle sm:px-5">Charge</th>
                  <th className="px-3 py-2 text-right font-mono text-[10.5px] font-medium uppercase tracking-[0.6px] text-subtle">Amount</th>
                  <th className="px-3 py-2 text-right font-mono text-[10.5px] font-medium uppercase tracking-[0.6px] text-subtle">Paid</th>
                  <th className="px-3 py-2 text-right font-mono text-[10.5px] font-medium uppercase tracking-[0.6px] text-subtle">Remaining</th>
                  <th className="px-3 py-2 text-left font-mono text-[10.5px] font-medium uppercase tracking-[0.6px] text-subtle">Status</th>
                  {canOperate ? <th aria-label="Actions" /> : null}
                </tr>
              </thead>
              <tbody>
                {registrationCharges.map((c) => (
                  <Tr key={c.id}>
                    <Td className="px-4 sm:px-5">
                      <p className="text-[13px] text-foreground">{registrationChargeTypeLabel(c.charge_type)}</p>
                      {c.description ? (
                        <p className="mt-0.5 text-[11.5px] text-muted">{c.description}</p>
                      ) : null}
                    </Td>
                    <Td align="right"><Amount value={c.amount} tone="muted" /></Td>
                    <Td align="right"><Amount value={c.paid_amount} tone="positive" /></Td>
                    <Td align="right"><Amount value={registrationChargeOutstanding(c)} /></Td>
                    <Td><StatusPill status={c.status} /></Td>
                    {canOperate ? (
                      <Td>
                        {c.status === "ACTIVE" ? (
                          <RegistrationChargeEditButton
                            charge={{
                              id: c.id,
                              chargeType: c.charge_type,
                              description: c.description,
                              amount: c.amount,
                              paidAmount: c.paid_amount,
                              dueDate: c.due_date,
                              bmrNumber: bmr.bmr_number,
                            }}
                          />
                        ) : null}
                      </Td>
                    ) : null}
                  </Tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card>
        <CardHeader
          eyebrow="Payments"
          title="Payment information"
          description="Record money actually received — allocations land in the authoritative ledger"
          actions={canOperate && bmr.status === "ACTIVE" ? <RecordPaymentButton bmrId={bmr.id} /> : null}
        />
        <dl className="grid grid-cols-1 gap-0 sm:grid-cols-3">
          <div className="border-b border-edge-soft px-4 py-3 sm:border-b-0 sm:border-r sm:px-5">
            <dt className="font-mono text-[10.5px] uppercase tracking-[0.6px] text-subtle">Total paid</dt>
            <dd className="mt-1"><Amount value={ledger.total_paid} tone="positive" /></dd>
          </div>
          <div className="border-b border-edge-soft px-4 py-3 sm:border-b-0 sm:border-r sm:px-5">
            <dt className="font-mono text-[10.5px] uppercase tracking-[0.6px] text-subtle">Outstanding</dt>
            <dd className="mt-1"><Amount value={ledger.remaining} tone={(ledger.remaining ?? 0) > 0 ? "brick" : "positive"} /></dd>
          </div>
          <div className="px-4 py-3 sm:px-5">
            <dt className="font-mono text-[10.5px] uppercase tracking-[0.6px] text-subtle">Refunded</dt>
            <dd className="mt-1"><Amount value={refundSummary?.refunded_amount ?? 0} tone="muted" /></dd>
          </div>
        </dl>
        <p className="border-t border-edge-soft px-4 py-2.5 text-[11.5px] text-muted sm:px-5">
          Editing financial configuration and recording payments are separate operations — configuration changes
          what the customer owes; payments record what was received. Payment history is never rewritten.
        </p>
      </Card>
    </div>
  );
}

function DisplayStatusPill({ state }: { state: InstallmentDisplayState }) {
  if (state === "CANCELLED") return <StatusPill status="CANCELLED" />;
  if (state === "PAID") return <StatusPill status="PAID" />;
  return <StatusPill label="Unpaid" tone="pending" />;
}

export function InstallmentsTab({ installments }: { installments: InstallmentDisplayRow[] }) {
  const totalInstallments = installments.length;
  const totalScheduled = installments.reduce((sum, i) => sum + i.amount, 0);
  const totalPaid = installments.reduce((sum, i) => sum + i.paid_amount, 0);
  const totalRemaining = installments.reduce((sum, i) => sum + i.remaining, 0);

  // Find next payment: first installment that is not fully paid, ordered by installment_no
  const nextPayment = installments
    .filter((i) => i.paid_amount < i.amount)
    .sort((a, b) => a.installment_no - b.installment_no)[0];

  const isFullyPaid = totalRemaining === 0;

  return (
    <Card>
      <CardHeader
        eyebrow="Schedule"
        title="Installment Schedule"
        description={
          <>
            {totalInstallments} installments ·{" "}
            <span className="font-mono text-[12.5px] text-muted">
              {formatTaka(totalScheduled)}
            </span>{" "}
            scheduled ·{" "}
            <span className="font-mono text-[12.5px] text-positive">
              {formatTaka(totalPaid)}
            </span>{" "}
            paid ·{" "}
            <span className="font-mono text-[12.5px] text-brick">
              {formatTaka(totalRemaining)}
            </span>{" "}
            remaining
          </>
        }
      />
      {!isFullyPaid && nextPayment ? (
        <div className="border-b border-edge-soft px-4 py-3 sm:px-5 bg-surface-muted/50">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-2">
              <span className="font-mono text-[10.5px] uppercase tracking-[1.3px] text-subtle">Next installment</span>
              <span className="px-2 py-0.5 rounded-full bg-accent-wash text-accent-strong font-mono text-[10.5px]">
                Installment #{nextPayment.installment_no}
              </span>
              <span className="text-foreground">
                <Money value={nextPayment.amount} />
              </span>
            </div>
          </div>
        </div>
      ) : isFullyPaid ? (
        <div className="border-b border-edge-soft px-4 py-3 sm:px-5 bg-surface-muted/50">
          <div className="flex items-center gap-2">
            <span className="font-mono text-[10.5px] uppercase tracking-[1.3px] text-subtle">Schedule completed</span>
            <StatusPill status="PAID" label="All installments paid" />
          </div>
        </div>
      ) : null}
      {installments.length === 0 ? (
        <EmptyState title="No installment schedule" />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className="border-b border-edge-soft">
                <th className="px-4 py-2 text-center font-mono text-[10.5px] font-medium uppercase tracking-[0.6px] text-subtle sm:px-5">#</th>
                <th className="px-3 py-2 text-right font-mono text-[10.5px] font-medium uppercase tracking-[0.6px] text-subtle">Amount</th>
                <th className="px-3 py-2 text-right font-mono text-[10.5px] font-medium uppercase tracking-[0.6px] text-subtle">Paid</th>
                <th className="px-3 py-2 text-right font-mono text-[10.5px] font-medium uppercase tracking-[0.6px] text-subtle">Remaining</th>
                <th className="px-3 py-2 text-left font-mono text-[10.5px] font-medium uppercase tracking-[0.6px] text-subtle">Status</th>
              </tr>
            </thead>
            <tbody>
              {installments.map((i) => {
                const isPaid = i.paid_amount >= i.amount;
                const isPartiallyPaid = i.paid_amount > 0 && i.paid_amount < i.amount;
                return (
                  <Tr
                    key={i.id}
                    className={cn(
                      isPaid && "bg-positive/5",
                      isPartiallyPaid && "bg-pending/5",
                      i.displayState === "CANCELLED" && "bg-muted/5"
                    )}
                  >
                    <Td align="center" className="font-mono text-[12.5px] text-muted sm:px-5">
                      {i.installment_no}
                    </Td>
                    <Td align="right"><Amount value={i.amount} tone="muted" /></Td>
                    <Td align="right"><Amount value={i.paid_amount} tone="positive" /></Td>
                    <Td align="right">
                      <Amount value={i.remaining} tone={i.remaining > 0 ? "brick" : "positive"} />
                    </Td>
                    <Td>
                      <DisplayStatusPill state={i.displayState} />
                    </Td>
                  </Tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

export function PaymentsTab({
  payments,
  bmrId,
  canOperate,
  isAdmin,
  refundablePaymentIds = [],
  bmrStatus,
}: {
  payments: PaymentRow[];
  bmrId: string;
  /** Class A: recording a payment is a normal company operation. */
  canOperate: boolean;
  isAdmin: boolean;
  /** ADMIN-only: payments of this BMR that hold refundable ACTIVE allocations. */
  refundablePaymentIds?: string[];
  /** Status of this BMR — refunds/edit are locked (DB-enforced, migration 00042) when it is not ACTIVE. */
  bmrStatus?: BmrRow["status"] | null;
}) {
  const refundable = new Set(refundablePaymentIds);
  const paymentsLocked = bmrStatus !== undefined && bmrStatus !== "ACTIVE";
  return (
    <Card>
      <CardHeader
        eyebrow="Ledger"
        title="Payments"
        description={`${payments.length} payment records`}
        actions={canOperate && !paymentsLocked ? <RecordPaymentButton bmrId={bmrId} /> : null}
      />
      {payments.length === 0 ? (
        <EmptyState title="No payments recorded" />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className="border-b border-edge-soft">
                <th className="px-4 py-2 text-left font-mono text-[10.5px] font-medium uppercase tracking-[0.6px] text-subtle sm:px-5">Receipt</th>
                <th className="px-3 py-2 text-right font-mono text-[10.5px] font-medium uppercase tracking-[0.6px] text-subtle">Amount</th>
                <th className="px-3 py-2 text-left font-mono text-[10.5px] font-medium uppercase tracking-[0.6px] text-subtle">Method</th>
                <th className="px-3 py-2 text-right font-mono text-[10.5px] font-medium uppercase tracking-[0.6px] text-subtle">Date</th>
                <th className="px-3 py-2 text-left font-mono text-[10.5px] font-medium uppercase tracking-[0.6px] text-subtle">Status</th>
                {isAdmin ? <th aria-label="Actions" /> : null}
              </tr>
            </thead>
            <tbody>
              {payments.map((p) => (
                <Tr key={p.id}>
                  <Td className="px-4 sm:px-5">
                    <Link
                      href={`/financial/payments/${p.id}`}
                      className="font-mono text-[12.5px] text-foreground hover:underline"
                    >
                      {p.receipt_number ?? "—"}
                    </Link>
                  </Td>
                  <Td align="right"><Amount value={p.amount ?? 0} /></Td>
                  <Td><MethodTag method={p.method} /></Td>
                  <Td align="right" className="font-mono text-[12.5px] text-muted">{formatDate(p.payment_date)}</Td>
                  <Td>
                    <div className="flex items-center gap-2">
                      <StatusPill status={p.status} />
                      {/* Valid-but-locked: ACTIVE payment on a COMPLETED/CANCELLED
                          BMR is final — the DB rejects every mutation (00042). */}
                      {p.status === "ACTIVE" && paymentsLocked ? (
                        <StatusPill
                          status="FINALIZED"
                          label="Finalized"
                          tone="neutral"
                          withDot={false}
                          title={`BMR ${titleCase(bmrStatus ?? "unavailable")} — financial records are frozen`}
                        />
                      ) : null}
                      {p.status === "BOUNCED" && p.bounce_reason ? (
                        <span className="hidden truncate text-[11.5px] text-muted sm:inline">
                          {p.bounce_reason}
                        </span>
                      ) : null}
                    </div>
                  </Td>
                  {isAdmin ? (
                    <Td align="right">
                      {p.status === "ACTIVE" && !paymentsLocked && refundable.has(p.id) ? (
                        <Link href={`/financial/refunds/new?payment=${p.id}`}>
                          <Button size="sm" variant="secondary">
                            Refund
                          </Button>
                        </Link>
                      ) : null}
                    </Td>
                  ) : null}
                </Tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

export function DevChargesTab({
  charges,
  bmrId,
  canOperate,
}: {
  charges: DevChargeRow[];
  bmrId: string;
  /** Class A: adding and editing development charges are normal operations. */
  canOperate: boolean;
}) {
  return (
    <Card>
      <CardHeader
        eyebrow="Charges"
        title="Development Charges"
        description={`${charges.length} charges`}
        actions={canOperate ? <DevChargeAddButton bmrId={bmrId} /> : null}
      />
      {charges.length === 0 ? (
        <EmptyState title="No development charges" />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className="border-b border-edge-soft">
                <th className="px-4 py-2 text-left font-mono text-[10.5px] font-medium uppercase tracking-[0.6px] text-subtle sm:px-5">Label</th>
                <th className="px-3 py-2 text-right font-mono text-[10.5px] font-medium uppercase tracking-[0.6px] text-subtle">Due</th>
                <th className="px-3 py-2 text-right font-mono text-[10.5px] font-medium uppercase tracking-[0.6px] text-subtle">Paid</th>
                <th className="px-3 py-2 text-right font-mono text-[10.5px] font-medium uppercase tracking-[0.6px] text-subtle">Remaining</th>
                <th className="px-3 py-2 text-left font-mono text-[10.5px] font-medium uppercase tracking-[0.6px] text-subtle">Status</th>
                {canOperate ? <th aria-label="Actions" /> : null}
              </tr>
            </thead>
            <tbody>
              {charges.map((c) => (
                <Tr key={c.id}>
                  <Td className="px-4 sm:px-5 text-foreground">{c.label ?? "—"}</Td>
                  <Td align="right"><Amount value={c.amount_due} tone="muted" /></Td>
                  <Td align="right"><Amount value={c.paid_amount} tone="positive" /></Td>
                  <Td align="right"><Amount value={c.amount_due - c.paid_amount} /></Td>
                  <Td><StatusPill status={c.status} /></Td>
                  {canOperate ? (
                    <Td>
                      {c.status === "ACTIVE" ? (
                        <DevChargeEditButton
                          charge={{ id: c.id, label: c.label ?? "", amountDue: c.amount_due, paidAmount: c.paid_amount }}
                        />
                      ) : null}
                    </Td>
                  ) : null}
                </Tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

export function RegistrationChargesTab({
  charges,
  bmrId,
  canEdit,
  isAdmin,
}: {
  charges: RegistrationChargeTableRowData[];
  bmrId: string;
  /** Class A: adding and editing charges are normal operations. */
  canEdit: boolean;
  /** Class B: voiding a charge stays ADMIN-only. */
  isAdmin: boolean;
}) {
  // Server-derived display rows; totals come from the same authoritative
  // ledger-maintained columns the global Registration Charges module uses.
  const active = charges.filter((c) => c.status === "ACTIVE");
  const payable = active.reduce((sum, c) => sum + c.amount, 0);
  const paid = active.reduce((sum, c) => sum + c.paidAmount, 0);
  return (
    <Card>
      <CardHeader
        eyebrow="Charges"
        title="Registration Charges"
        description={`${active.length} active charge${active.length === 1 ? "" : "s"} · ${formatTaka(payable)} payable · ${formatTaka(paid)} paid`}
        actions={canEdit ? <RegistrationChargeAddButton bmrId={bmrId} /> : null}
      />
      <RegistrationChargesTable
        rows={charges}
        canEdit={canEdit}
        isAdmin={isAdmin}
        showBmr={false}
        emptyDescription="No registration charges for this BMR yet."
      />
    </Card>
  );
}

export function RefundsTab({
  refunds,
  isAdmin,
  refundablePayments = [],
  bmrActive,
}: {
  refunds: RefundRow[];
  isAdmin: boolean;
  /** ADMIN-only: ACTIVE payments of this BMR with refundable ACTIVE allocations. */
  refundablePayments?: BmrRefundablePayment[];
  /** Refund entry is locked once the BMR is no longer ACTIVE (migration 00042). */
  bmrActive: boolean;
}) {
  return (
    <Card>
      <CardHeader
        eyebrow="Ledger"
        title="Refunds"
        description={`${refunds.length} refund records`}
        actions={isAdmin && bmrActive ? <BmrRefundButton payments={refundablePayments} label="New Refund" /> : null}
      />
      {refunds.length === 0 ? (
        <EmptyState title="No refunds" />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className="border-b border-edge-soft">
                <th className="px-4 py-2 text-left font-mono text-[10.5px] font-medium uppercase tracking-[0.6px] text-subtle sm:px-5">Date</th>
                <th className="px-3 py-2 text-right font-mono text-[10.5px] font-medium uppercase tracking-[0.6px] text-subtle">Amount</th>
                <th className="px-3 py-2 text-left font-mono text-[10.5px] font-medium uppercase tracking-[0.6px] text-subtle">Method</th>
                <th className="px-3 py-2 text-left font-mono text-[10.5px] font-medium uppercase tracking-[0.6px] text-subtle">Reason</th>
                <th className="px-3 py-2 text-left font-mono text-[10.5px] font-medium uppercase tracking-[0.6px] text-subtle">Status</th>
              </tr>
            </thead>
            <tbody>
              {refunds.map((r) => (
                <Tr key={r.id}>
                  <Td className="px-4 sm:px-5">
                    <Link
                      href={`/financial/refunds/${r.id}`}
                      className="font-mono text-[12.5px] text-foreground hover:underline"
                    >
                      {formatDate(r.refund_date)}
                    </Link>
                  </Td>
                  <Td align="right"><Amount value={r.amount} tone="brick" /></Td>
                  <Td><MethodTag method={r.method} /></Td>
                  <Td className="max-w-xs truncate text-muted">{r.reason}</Td>
                  <Td><StatusPill status={r.status} /></Td>
                </Tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

export function OwnershipTab({
  history,
  ownerMap,
}: {
  history: OwnershipHistoryRow[];
  ownerMap: Map<string, { full_name: string }>;
}) {
  return (
    <Card>
      <CardHeader eyebrow="History" title="Ownership" description={`${history.length} ownership period(s)`} />
      {history.length === 0 ? (
        <EmptyState title="No ownership history" />
      ) : (
        <ol className="px-4 py-4 sm:px-5">
          {history.map((h, idx) => {
            const isCurrent = h.valid_to === null;
            return (
              <li key={h.id} className="relative flex gap-3 pb-4 last:pb-0">
                {idx < history.length - 1 ? (
                  <span
                    aria-hidden
                    className="absolute left-[7px] top-3.5 h-[calc(100%-1.5rem)] w-px bg-edge-soft"
                  />
                ) : null}
                <span
                  aria-hidden
                  className={cn(
                    "relative mt-1.5 h-3.5 w-3.5 shrink-0 rounded-full border-2",
                    isCurrent
                      ? "border-accent bg-accent-wash"
                      : "border-edge bg-surface"
                  )}
                />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-serif text-[15.5px] text-foreground">
                      {ownerMap.get(h.owner_customer_id)?.full_name ?? "—"}
                    </p>
                    {isCurrent ? <StatusPill status="ACTIVE" label="Current" /> : null}
                  </div>
                  <p className="mt-0.5 font-mono text-[11px] text-subtle">
                    {formatDate(h.valid_from)} → {h.valid_to ? formatDate(h.valid_to) : "present"}
                  </p>
                  {h.reason ? <p className="mt-1 text-[12.5px] text-muted">{h.reason}</p> : null}
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </Card>
  );
}

export function DocumentsTab({
  documents,
  uploaderMap,
  bmrId,
  isAdmin,
}: {
  documents: BmrDocumentRow[];
  uploaderMap: Map<string, ProfileRow>;
  bmrId: string;
  isAdmin: boolean;
}) {
  return (
    <Card>
      <CardHeader
        eyebrow="Records"
        title="Documents"
        description="Versioned BMR documents"
        actions={isAdmin ? <BmrDocumentButton bmrId={bmrId} /> : null}
      />
      {documents.length === 0 ? (
        <EmptyState
          title="No documents uploaded"
          description="Versioned BMR documents appear here once uploaded."
        />
      ) : (
        <div className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-2 sm:p-5 lg:grid-cols-3">
          {documents.map((d) => (
            <div
              key={d.id}
              className="flex flex-col rounded-[10px] border border-edge-soft bg-surface p-3.5 transition-colors hover:border-edge"
            >
              <div className="flex items-start gap-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[6px] border border-edge bg-surface-muted text-muted">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" className="h-4 w-4" aria-hidden>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 14.25v-2.625a3.375 3.375 0 00-3.375-3.375h-1.5A1.125 1.125 0 0113.5 7.125v-1.5a3.375 3.375 0 00-3.375-3.375H8.25m2.25 0H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 00-9-9z" />
                  </svg>
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13px] font-medium text-foreground">
                    {d.original_filename}
                  </p>
                  <p className="mt-0.5 font-mono text-[10.5px] uppercase tracking-[0.6px] text-subtle">
                    {titleCase(d.document_type)} · v{d.version}
                  </p>
                </div>
              </div>
              <div className="mt-3 flex items-center justify-between gap-2 border-t border-edge-soft pt-3">
                <div className="min-w-0">
                  <p className="truncate text-[11.5px] text-muted">
                    {uploaderMap.get(d.uploaded_by)?.full_name ?? "—"}
                  </p>
                  <p className="font-mono text-[10.5px] text-subtle">{formatDate(d.created_at)}</p>
                </div>
                <div className="flex items-center gap-2">
                  <a
                    href={`/api/documents/download?type=bmr&id=${d.id}`}
                    className="text-[12px] font-medium text-muted hover:text-foreground"
                  >
                    Download
                  </a>
                  {isAdmin ? <DocumentRemoveButton kind="bmr" documentId={d.id} /> : null}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

export function RegistrationsTab({ registrations }: { registrations: LandRegistrationRow[] }) {
  // BMR-side summary of the deeds recorded against this account
  // (land_registrations.bmr_id -> bmr_accounts.id). The canonical record stays
  // /land-registration/[id]; this tab is a relationship view with navigation.
  return (
    <Card>
      <CardHeader
        eyebrow="Records"
        title="Land Registration"
        description={
          registrations.length === 0
            ? "Deeds recorded against this BMR account"
            : `${registrations.length} registration record(s)`
        }
      />
      {registrations.length === 0 ? (
        <EmptyState
          title="No land registration yet"
          description="The deed recorded against this BMR will appear here once the land registration is completed."
        />
      ) : (
        <ul className="divide-y divide-edge-soft px-4 py-2 sm:px-5">
          {registrations.map((r) => {
            const downloadHref = `/api/land-registrations/documents/download?id=${r.id}`;
            return (
              <li key={r.id} className="py-4">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <Link
                    href={`/land-registration/${r.id}`}
                    className="font-serif text-[16px] text-foreground hover:underline"
                  >
                    {r.deed_number}
                  </Link>
                  <p className="font-mono text-[10.5px] tracking-[0.6px] text-subtle">
                    Registered {formatDate(r.registration_date)}
                  </p>
                </div>
                <dl className="mt-2 grid grid-cols-1 gap-x-8 gap-y-1 text-[12.8px] sm:grid-cols-3">
                  <div className="flex items-baseline justify-between gap-3">
                    <dt className="text-muted">Purchaser</dt>
                    <dd className="text-right text-foreground">{r.purchaser_name}</dd>
                  </div>
                  <div className="flex items-baseline justify-between gap-3">
                    <dt className="text-muted">Seller</dt>
                    <dd className="text-right text-foreground">{r.seller_name}</dd>
                  </div>
                  <div className="flex items-baseline justify-between gap-3">
                    <dt className="text-muted">Plot size</dt>
                    <dd className="text-right text-foreground">
                      {Number(r.plot_size)} {r.plot_size_unit}
                    </dd>
                  </div>
                </dl>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <Link
                    href={`/land-registration/${r.id}`}
                    className="inline-flex h-7 items-center rounded-[4px] border border-edge bg-surface px-3 text-[12px] font-medium text-foreground hover:bg-surface-muted"
                  >
                    View Registration
                  </Link>
                  {r.document_storage_key ? (
                    <a
                      href={downloadHref}
                      className="inline-flex h-7 items-center rounded-[4px] border border-edge bg-surface px-3 text-[12px] font-medium text-foreground hover:bg-surface-muted"
                    >
                      View Deed
                    </a>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

export function AuditTab({ logs }: { logs: AuditLogRow[] }) {
  return (
    <Card>
      <CardHeader eyebrow="Audit" title="Activity" description={`${logs.length} events for this BMR`} />
      {logs.length === 0 ? (
        <EmptyState title="No audit events" />
      ) : (
        <ol className="px-4 py-4 sm:px-5">
          {logs.map((l, idx) => (
            <li key={l.id} className="relative flex gap-3 pb-4 last:pb-0">
              {idx < logs.length - 1 ? (
                <span
                  aria-hidden
                  className="absolute left-[7px] top-3.5 h-[calc(100%-1.5rem)] w-px bg-edge-soft"
                />
              ) : null}
              <span
                aria-hidden
                className="relative mt-1.5 h-3.5 w-3.5 shrink-0 rounded-full border-2 border-edge bg-surface"
              />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[13px] font-medium text-foreground">
                    {titleCase(l.action)}
                  </p>
                  <p className="font-mono text-[10.5px] text-subtle">
                    {formatDateTime(l.created_at)}
                  </p>
                </div>
                <p className="mt-0.5 text-[12.5px] text-muted">
                  {l.summary ?? `${l.entity_type} · ${l.entity_id}`}
                </p>
              </div>
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}
