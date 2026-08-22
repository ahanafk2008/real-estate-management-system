import Link from "next/link";
import type { LedgerRow } from "@/lib/repositories/ledger.repository";
import type { BmrRow, BmrPropertyRow } from "@/lib/repositories/bmr.repository";
import type { InstallmentRow } from "@/lib/repositories/installment.repository";
import type { DevChargeRow } from "@/lib/repositories/devCharge.repository";
import type { RefundRow } from "@/lib/repositories/refund.repository";
import type { OwnershipHistoryRow } from "@/lib/repositories/ownership.repository";
import type { BmrDocumentRow } from "@/lib/repositories/document.repository";
import type { AuditLogRow } from "@/lib/repositories/audit.repository";
import type { PaymentRow } from "@/lib/repositories/payment.repository";
import type { ProfileRow } from "@/lib/repositories/profile.repository";
import type { PropertyRow } from "@/lib/repositories/property.repository";
import type { BmrRefundSummary } from "@/lib/repositories/refund.repository";
import { Money } from "@/components/ui/money";
import { StatusBadge } from "@/components/ui/badge";
import { Card, CardHeader } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/feedback";
import { formatDate, formatDateTime, titleCase } from "@/utils/format";
import { BmrDocumentButton } from "./document-button";
import { DevChargeAddButton } from "./dev-charge-button";
import { DocumentArchiveButton } from "@/components/lifecycle/archive-buttons";

function Amount({ value }: { value: number }) {
  return (
    <span className="tabular-nums">
      <Money value={value} />
    </span>
  );
}

export function OverviewTab({
  ledger,
  bmr,
  links,
  propertyMap,
  refundSummary,
}: {
  ledger: LedgerRow;
  bmr: BmrRow;
  links: BmrPropertyRow[];
  propertyMap: Map<string, PropertyRow>;
  refundSummary: BmrRefundSummary | null;
}) {
  const sections: { label: string; payable: number; paid: number }[] = [
    { label: "Booking Money", payable: ledger.booking_money_payable, paid: ledger.booking_money_paid },
    { label: "Installments", payable: ledger.installments_payable, paid: ledger.installments_paid },
    { label: "Development Charges", payable: ledger.dev_charges_payable, paid: ledger.dev_charges_paid },
  ];
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <Card>
        <CardHeader title="Financial breakdown" />
        <div className="divide-y divide-edge">
          {sections.map((s) => (
            <div key={s.label} className="grid grid-cols-3 px-4 py-2.5 text-sm">
              <span className="text-muted">{s.label}</span>
              <span className="text-right text-muted">
                <Amount value={s.payable} />
              </span>
              <span className="text-right font-medium text-success">
                <Amount value={s.paid} />
              </span>
            </div>
          ))}
          <div className="grid grid-cols-3 bg-surface-muted px-4 py-2.5 text-sm font-semibold">
            <span className="text-foreground">Total</span>
            <span className="text-right text-foreground">
              <Amount value={ledger.total_payable} />
            </span>
            <span className="text-right text-success">
              <Amount value={ledger.total_paid} />
            </span>
          </div>
        </div>
      </Card>

      <div className="space-y-4">
        <Card>
          <CardHeader title={`Plots (${links.length})`} />
          {links.length === 0 ? (
            <EmptyState title="No plots linked" />
          ) : (
            <ul className="divide-y divide-edge">
              {links.map((l) => {
                const property = propertyMap.get(l.property_id);
                return (
                  <li key={l.id} className="flex items-center justify-between gap-2 px-4 py-2.5 text-sm">
                    <div className="min-w-0">
                      <Link href={`/properties/${l.property_id}`} className="font-medium text-foreground hover:underline">
                        Plot {property?.plot_number ?? "—"}
                      </Link>
                      <p className="text-xs text-muted">
                        Booking money <Amount value={l.booking_money_amount} /> · received{" "}
                        <Amount value={l.booking_money_received} />
                      </p>
                    </div>
                    <StatusBadge status={l.status} />
                  </li>
                );
              })}
            </ul>
          )}
        </Card>

        <Card>
          <CardHeader title="Schedule" />
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 px-4 py-3 text-sm">
            <dt className="text-muted">Installments</dt>
            <dd className="text-right font-medium text-foreground">{bmr.installment_count}</dd>
            <dt className="text-muted">Installment amount</dt>
            <dd className="text-right font-medium text-foreground">
              <Amount value={bmr.installment_amount} />
            </dd>
            <dt className="text-muted">Refunded (active)</dt>
            <dd className="text-right font-medium text-foreground">
              <Amount value={refundSummary?.refunded_amount ?? 0} />
            </dd>
          </dl>
        </Card>
      </div>
    </div>
  );
}

export function PropertiesTab({
  links,
  propertyMap,
}: {
  links: BmrPropertyRow[];
  propertyMap: Map<string, PropertyRow>;
}) {
  return (
    <Card>
      <CardHeader title="Properties" description="Plots linked to this BMR" />
      {links.length === 0 ? (
        <EmptyState title="No plots linked to this BMR" />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-edge bg-surface-muted text-left text-xs uppercase tracking-wide text-muted">
                <th className="px-3 py-2">Plot</th>
                <th className="px-3 py-2">Booking Date</th>
                <th className="px-3 py-2 text-right">Booking Money</th>
                <th className="px-3 py-2 text-right">Received</th>
                <th className="px-3 py-2 text-right">Remaining</th>
                <th className="px-3 py-2">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-edge">
              {links.map((l) => {
                const property = propertyMap.get(l.property_id);
                return (
                  <tr key={l.id} className="hover:bg-surface-muted">
                    <td className="px-3 py-2.5 font-medium">
                      <Link href={`/properties/${l.property_id}`} className="text-foreground hover:underline">
                        Plot {property?.plot_number ?? "—"}
                      </Link>
                    </td>
                    <td className="px-3 py-2.5 text-muted">{formatDate(l.booking_date)}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-foreground">
                      <Amount value={l.booking_money_amount} />
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-success">
                      <Amount value={l.booking_money_received} />
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-foreground">
                      <Amount value={l.booking_money_amount - l.booking_money_received} />
                    </td>
                    <td className="px-3 py-2.5">
                      <StatusBadge status={l.status} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

export function InstallmentsTab({ installments }: { installments: InstallmentRow[] }) {
  const paidCount = installments.filter((i) => i.paid_amount > 0).length;
  return (
    <Card>
      <CardHeader
        title="Installment Schedule"
        description={`${installments.length} installments · ${paidCount} paid · ${installments.length - paidCount} unpaid`}
      />
      {installments.length === 0 ? (
        <EmptyState title="No installment schedule" />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-edge bg-surface-muted text-left text-xs uppercase tracking-wide text-muted">
                <th className="px-3 py-2 text-center">#</th>
                <th className="px-3 py-2 text-right">Amount</th>
                <th className="px-3 py-2 text-right">Paid</th>
                <th className="px-3 py-2">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-edge">
              {installments.map((i) => (
                <tr key={i.id} className={i.paid_amount > 0 ? "bg-success-soft/30" : "hover:bg-surface-muted"}>
                  <td className="px-3 py-1.5 text-center text-muted">{i.installment_no}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums text-foreground">
                    <Amount value={i.amount} />
                  </td>
                  <td className="px-3 py-1.5 text-right tabular-nums text-success">
                    <Amount value={i.paid_amount} />
                  </td>
                  <td className="px-3 py-1.5">
                    <StatusBadge status={i.paid_amount > 0 ? "PAID" : "UNPAID"} label={i.paid_amount > 0 ? "Paid" : "Unpaid"} />
                  </td>
                </tr>
              ))}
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
  isAdmin,
}: {
  payments: PaymentRow[];
  bmrId: string;
  isAdmin: boolean;
}) {
  return (
    <Card>
      <CardHeader
        title="Payments"
        description={`${payments.length} payment records`}
        actions={
          isAdmin ? (
            <Link href={`/financial/payments/new?bmr=${bmrId}`} className="text-sm font-medium text-foreground underline-offset-2 hover:underline">
              Record payment
            </Link>
          ) : null
        }
      />
      {payments.length === 0 ? (
        <EmptyState title="No payments recorded" />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-edge bg-surface-muted text-left text-xs uppercase tracking-wide text-muted">
                <th className="px-3 py-2">Receipt</th>
                <th className="px-3 py-2 text-right">Amount</th>
                <th className="px-3 py-2">Method</th>
                <th className="px-3 py-2 max-sm:hidden">Date</th>
                <th className="px-3 py-2">Status</th>
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-edge">
              {payments.map((p) => (
                <tr key={p.id} className="hover:bg-surface-muted">
                  <td className="px-3 py-2.5 font-medium">
                    <Link href={`/financial/payments/${p.id}`} className="text-foreground hover:underline">
                      {p.receipt_number ?? "—"}
                    </Link>
                  </td>
                  <td className="px-3 py-2.5 text-right font-medium tabular-nums text-foreground">
                    <Amount value={p.amount} />
                  </td>
                  <td className="px-3 py-2.5 text-muted">{titleCase(p.method)}</td>
                  <td className="px-3 py-2.5 text-muted max-sm:hidden">{formatDate(p.payment_date)}</td>
                  <td className="px-3 py-2.5">
                    <StatusBadge status={p.status} />
                  </td>
                  <td className="px-3 py-2.5 text-right">
                    <Link href={`/financial/payments/${p.id}`} className="text-xs font-medium text-muted hover:text-foreground">
                      Open
                    </Link>
                  </td>
                </tr>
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
  isAdmin,
}: {
  charges: DevChargeRow[];
  bmrId: string;
  isAdmin: boolean;
}) {
  return (
    <Card>
      <CardHeader
        title="Development Charges"
        description={`${charges.length} charges`}
        actions={isAdmin ? <DevChargeAddButton bmrId={bmrId} /> : null}
      />
      {charges.length === 0 ? (
        <EmptyState title="No development charges" />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-edge bg-surface-muted text-left text-xs uppercase tracking-wide text-muted">
                <th className="px-3 py-2">Label</th>
                <th className="px-3 py-2 text-right">Amount Due</th>
                <th className="px-3 py-2 text-right">Paid</th>
                <th className="px-3 py-2 text-right max-sm:hidden">Remaining</th>
                <th className="px-3 py-2">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-edge">
              {charges.map((c) => (
                <tr key={c.id} className="hover:bg-surface-muted">
                  <td className="px-3 py-2.5 font-medium text-foreground">{c.label ?? "—"}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums text-foreground">
                    <Amount value={c.amount_due} />
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums text-success">
                    <Amount value={c.paid_amount} />
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums text-foreground max-sm:hidden">
                    <Amount value={c.amount_due - c.paid_amount} />
                  </td>
                  <td className="px-3 py-2.5">
                    <StatusBadge status={c.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

export function RefundsTab({ refunds }: { refunds: RefundRow[] }) {
  return (
    <Card>
      <CardHeader title="Refunds" description={`${refunds.length} refund records`} />
      {refunds.length === 0 ? (
        <EmptyState title="No refunds" />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-edge bg-surface-muted text-left text-xs uppercase tracking-wide text-muted">
                <th className="px-3 py-2">Date</th>
                <th className="px-3 py-2 text-right">Amount</th>
                <th className="px-3 py-2">Method</th>
                <th className="px-3 py-2 max-md:hidden">Reason</th>
                <th className="px-3 py-2">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-edge">
              {refunds.map((r) => (
                <tr key={r.id} className="hover:bg-surface-muted">
                  <td className="px-3 py-2.5 text-muted">{formatDate(r.refund_date)}</td>
                  <td className="px-3 py-2.5 text-right font-medium tabular-nums text-danger">
                    <Amount value={r.amount} />
                  </td>
                  <td className="px-3 py-2.5 text-muted">{titleCase(r.method)}</td>
                  <td className="max-w-xs truncate px-3 py-2.5 text-muted max-md:hidden">{r.reason}</td>
                  <td className="px-3 py-2.5">
                    <StatusBadge status={r.status} />
                  </td>
                </tr>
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
      <CardHeader title="Ownership History" description={`${history.length} ownership period(s)`} />
      {history.length === 0 ? (
        <EmptyState title="No ownership history" />
      ) : (
        <ol className="divide-y divide-edge">
          {history.map((h, idx) => {
            const isCurrent = h.valid_to === null;
            return (
              <li key={h.id} className="flex items-start gap-3 px-4 py-3">
                <div className="flex flex-col items-center">
                  <span
                    className={
                      "mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full " +
                      (isCurrent ? "bg-success" : "bg-edge-strong")
                    }
                  />
                  {idx < history.length - 1 ? <span className="mt-1 h-full w-px bg-edge" /> : null}
                </div>
                <div className="min-w-0 flex-1 pb-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm font-semibold text-foreground">
                      {ownerMap.get(h.owner_customer_id)?.full_name ?? "—"}
                      {isCurrent ? <StatusBadge status="ACTIVE" label="Current" className="ml-2" /> : null}
                    </p>
                    <p className="text-xs text-muted">
                      {formatDate(h.valid_from)} → {h.valid_to ? formatDate(h.valid_to) : "present"}
                    </p>
                  </div>
                  {h.reason ? <p className="mt-0.5 text-xs text-muted">{h.reason}</p> : null}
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
        title="Documents"
        description="Versioned BMR documents"
        actions={isAdmin ? <BmrDocumentButton bmrId={bmrId} /> : null}
      />
      {documents.length === 0 ? (
        <EmptyState title="No documents uploaded" />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-edge bg-surface-muted text-left text-xs uppercase tracking-wide text-muted">
                <th className="px-3 py-2">Name</th>
                <th className="px-3 py-2">Type</th>
                <th className="px-3 py-2 text-center">Version</th>
                <th className="px-3 py-2 max-md:hidden">Uploaded by</th>
                <th className="px-3 py-2">Date</th>
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-edge">
              {documents.map((d) => (
                <tr key={d.id} className="hover:bg-surface-muted">
                  <td className="max-w-[240px] truncate px-3 py-2.5 font-medium text-foreground">{d.original_filename}</td>
                  <td className="px-3 py-2.5 text-muted">{titleCase(d.document_type)}</td>
                  <td className="px-3 py-2.5 text-center text-muted">{d.version}</td>
                  <td className="px-3 py-2.5 text-muted max-md:hidden">{uploaderMap.get(d.uploaded_by)?.full_name ?? "—"}</td>
                  <td className="px-3 py-2.5 text-muted">{formatDate(d.created_at)}</td>
                  <td className="px-3 py-2.5 text-right">
                    <div className="flex justify-end gap-2">
                      <a href={`/api/documents/download?type=bmr&id=${d.id}`} className="text-xs font-medium text-muted hover:text-foreground">
                        Download
                      </a>
                      {isAdmin ? <DocumentArchiveButton kind="bmr" documentId={d.id} /> : null}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

export function AuditTab({ logs }: { logs: AuditLogRow[] }) {
  return (
    <Card>
      <CardHeader title="Audit Trail" description={`${logs.length} events for this BMR`} />
      {logs.length === 0 ? (
        <EmptyState title="No audit events" />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-edge bg-surface-muted text-left text-xs uppercase tracking-wide text-muted">
                <th className="px-3 py-2">Date</th>
                <th className="px-3 py-2">Action</th>
                <th className="px-3 py-2">Entity</th>
                <th className="px-3 py-2 max-md:hidden">Description</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-edge">
              {logs.map((l) => (
                <tr key={l.id} className="hover:bg-surface-muted">
                  <td className="px-3 py-2.5 text-muted">{formatDateTime(l.created_at)}</td>
                  <td className="px-3 py-2.5 font-medium text-foreground">{titleCase(l.action)}</td>
                  <td className="px-3 py-2.5 text-muted">{l.entity_type}</td>
                  <td className="max-w-md truncate px-3 py-2.5 text-muted max-md:hidden">{l.summary ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
