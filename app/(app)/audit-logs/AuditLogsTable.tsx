"use client";

import { useState } from "react";
import { formatDateTime, formatDate, formatTaka, cn } from "@/utils/format";
import { transformAuditLog, getEntityDisplayName } from "@/lib/audit-display";
import type { AuditLogRow } from "@/lib/repositories/audit.repository";
import type { ProfileRow } from "@/lib/repositories/profile.repository";
import type { EnrichedAuditLog } from "@/lib/audit-enrichment";
import { CenteredDialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/badge";
import { Icon } from "@/components/layout/icons";

function formatDateSmart(value: string | null | undefined): string {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  const hasTime = d.getUTCHours() !== 0 || d.getUTCMinutes() !== 0 || d.getUTCSeconds() !== 0;
  return hasTime ? formatDateTime(value) : formatDate(value);
}

interface AuditLogsTableProps {
  rows: AuditLogRow[];
  actorMap: Map<string, ProfileRow>;
  enrichment: Map<string, EnrichedAuditLog>;
}

const ENUM_VALUE_MAP: Record<string, string> = {
  BOOKING: "Booking",
  INSTALLMENT: "Installment",
  DEV_CHARGE: "Development Charge",
  REFUND: "Refund",
  CASH: "Cash",
  CHEQUE: "Cheque",
  BANK_TRANSFER: "Bank Transfer",
  ONLINE: "Online",
  PENDING: "Pending",
  COMPLETED: "Completed",
  FAILED: "Failed",
  CANCELLED: "Cancelled",
  ACTIVE: "Active",
  INACTIVE: "Inactive",
};

function humanizeEnumValue(value: string): string {
  const upper = value.toUpperCase();
  return ENUM_VALUE_MAP[upper] ?? value;
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

function copyToClipboard(text: string) {
  if (typeof navigator !== "undefined" && navigator.clipboard) {
    navigator.clipboard.writeText(text).catch(() => {});
  }
}

function formatValue(key: string, value: unknown): React.ReactNode {
  if (value === null) return <span className="text-muted">—</span>;
  if (value === undefined) return <span className="text-muted">—</span>;

  if (typeof value === "boolean") {
    return (
      <span className={cn("font-medium", value ? "text-success" : "text-danger")}>
        {value ? "Yes" : "No"}
      </span>
    );
  }

  if (typeof value === "number") {
    const isMoney = key.toLowerCase().includes("amount") || key.toLowerCase().includes("price") || key.toLowerCase().includes("cost") || key.toLowerCase().includes("fee") || key.toLowerCase().includes("charge") || key.toLowerCase().includes("total") || key.toLowerCase().includes("due") || key.toLowerCase().includes("paid");
    return <span className="text-foreground">{isMoney ? formatTaka(value) : String(value)}</span>;
  }

  if (typeof value === "string") {
    if (isUuid(value)) {
      return (
        <span className="flex items-center gap-1 font-mono text-sm text-foreground">
          {value}
          <button
            type="button"
            onClick={() => copyToClipboard(value)}
            className="p-0.5 text-muted hover:text-foreground transition-colors"
            aria-label="Copy to clipboard"
            title="Copy"
          >
            <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
              <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
            </svg>
          </button>
        </span>
      );
    }
    const humanized = ENUM_VALUE_MAP[value.toUpperCase()] ? humanizeEnumValue(value) : value;
    return <span className="text-foreground">{humanized}</span>;
  }

  if (Array.isArray(value)) {
    return <span className="text-muted text-sm">[{value.length} items]</span>;
  }

  if (typeof value === "object") {
    return <span className="text-muted text-sm">Object</span>;
  }

  return <span className="text-foreground">{String(value)}</span>;
}

interface FieldRowProps {
  label: string;
  value: unknown;
}

function FieldRow({ label, value }: FieldRowProps) {
  return (
    <div className="grid grid-cols-[minmax(120px,180px)_minmax(0,1fr)] gap-3 px-4 py-3 items-start">
      <span className="font-mono text-xs text-muted shrink-0">{label}</span>
      <div className="text-sm text-foreground break-all min-w-0">{formatValue(label, value)}</div>
    </div>
  );
}

interface ExpandableSectionProps {
  title: string;
  children: React.ReactNode;
  defaultExpanded?: boolean;
  itemCount?: number;
}

function ExpandableSection({ title, children, defaultExpanded = false, itemCount }: ExpandableSectionProps) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  return (
    <div className="rounded-md border border-edge bg-surface overflow-hidden">
      <button
        type="button"
        className="w-full flex items-center justify-between gap-2 px-3 py-2.5 text-left hover:bg-surface-muted transition-colors"
        onClick={() => setExpanded(!expanded)}
        aria-expanded={expanded}
      >
        <span className="flex items-center gap-2">
          <span className="font-medium text-sm text-foreground">{title}</span>
          {itemCount !== undefined && (
            <span className="text-xs text-muted px-2 py-0.5 rounded bg-surface-muted">{itemCount} item{itemCount !== 1 ? "s" : ""}</span>
          )}
        </span>
        <svg
          className={cn("h-4 w-4 text-muted flex-shrink-0 transition-transform", expanded && "rotate-180")}
          viewBox="0 0 20 20"
          fill="currentColor"
          aria-hidden
        >
          <path d="M5.23 7.21a.75.75 0 011.06.02L10 11.168l3.71-3.938a.75.75 0 111.08 1.04l-4.25 4.5a.75.75 0 01-1.08 0l-4.25-4.5a.75.75 0 01.02-1.06z" />
        </svg>
      </button>
      {expanded && (
        <div className="border-t border-edge p-3 animate-in fade-in-0 duration-150 ease-out">
          {children}
        </div>
      )}
    </div>
  );
}

function getDisplayLabel(key: string): string {
  const labelMap: Record<string, string> = {
    bmr_id: "BMR Account ID",
    property_id: "Property ID",
    project_id: "Project ID",
    customer_id: "Customer ID",
    payment_date: "Payment Date",
    booking_date: "Booking Date",
    booking_money_amount: "Booking Money Amount",
    bmr_number: "BMR Number",
    installment_count: "Installment Count",
    installment_amount: "Installment Amount",
    receipt_number: "Receipt Number",
    transaction_reference: "Transaction Reference",
    cheque_number: "Cheque Number",
  };
  return labelMap[key] ?? key;
}

function renderDataSection(label: string, data: Record<string, unknown> | null | undefined) {
  if (!data || typeof data !== "object" || Object.keys(data).length === 0) return null;

  const entries = Object.entries(data);

  return (
    <div className="space-y-3">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted">{label}</p>
      <div className="rounded-lg border border-edge bg-surface overflow-hidden p-3">
        <div className="divide-y divide-edge/50">
          {entries.map(([key, value]) => {
            if (Array.isArray(value)) {
              return (
                <ExpandableSection key={key} title={getDisplayLabel(key)} itemCount={value.length}>
                  <div className="space-y-3">
                    {value.map((item, index) => (
                      <div key={index} className="rounded-lg border border-edge bg-surface p-4">
                        <p className="mb-2 text-xs font-medium text-muted uppercase tracking-wide">Item {index + 1}</p>
                        {typeof item === "object" && item !== null ? (
                          <div className="space-y-1.5">
                            {Object.entries(item).map(([k, v]) => (
                              <FieldRow key={k} label={getDisplayLabel(k)} value={v} />
                            ))}
                          </div>
                        ) : (
                          <FieldRow label="Value" value={item} />
                        )}
                      </div>
                    ))}
                  </div>
                </ExpandableSection>
              );
            }

            if (typeof value === "object" && value !== null) {
              const objEntries = Object.entries(value);
              return (
                <ExpandableSection key={key} title={getDisplayLabel(key)} itemCount={objEntries.length}>
                  <div className="space-y-2">
                    {objEntries.map(([k, v]) => (
                      <FieldRow key={k} label={getDisplayLabel(k)} value={v} />
                    ))}
                  </div>
                </ExpandableSection>
              );
            }

            return <FieldRow key={key} label={getDisplayLabel(key)} value={value} />;
          })}
        </div>
      </div>
    </div>
  );
}

function AuditMetadata({ row }: { row: AuditLogRow }) {
  const metadata = [
    { label: "Audit Record ID", value: row.id },
    { label: "Entity / Record Type", value: getEntityDisplayName(row.entity_type) },
    { label: "Raw Action", value: row.action },
    { label: "Entity Record ID", value: row.entity_id },
  ].filter((m) => m.value);

  return (
    <div className="rounded-lg border border-edge bg-surface-muted p-4">
      <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-muted">Audit Metadata</p>
      <div className="grid gap-3 sm:grid-cols-2">
        {metadata.map((item) => (
          <div key={item.label} className="rounded-md border border-edge bg-surface p-3">
            <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">{item.label}</p>
            <div className="flex items-center gap-2">
              <span className={cn("font-mono text-sm text-foreground break-all", isUuid(item.value) && "flex-1")}>
                {item.value}
              </span>
              {isUuid(item.value) && (
                <button
                  type="button"
                  onClick={() => copyToClipboard(item.value)}
                  className="p-1 text-muted hover:text-foreground transition-colors flex-shrink-0"
                  aria-label={`Copy ${item.label}`}
                  title="Copy"
                >
                  <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                    <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                    <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                  </svg>
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function TechnicalDetails({
  row,
}: {
  row: AuditLogRow;
}) {
  const [expanded, setExpanded] = useState(false);

  const hasTechnicalData =
    row.entity_id ||
    row.old_values ||
    row.new_values ||
    row.summary;

  if (!hasTechnicalData) return null;

  return (
    <div className="border-t border-edge">
      <Button
        variant="ghost"
        size="sm"
        className="w-full justify-start text-left py-2 text-xs font-semibold uppercase tracking-wide text-muted hover:text-foreground"
        onClick={() => setExpanded(!expanded)}
        aria-expanded={expanded}
      >
        <span className="flex items-center gap-2">
          Technical Details
          <svg
            className={cn("h-4 w-4 transition-transform", expanded && "rotate-180")}
            viewBox="0 0 20 20"
            fill="currentColor"
            aria-hidden
          >
            <path d="M5.23 7.21a.75.75 0 011.06.02L10 11.168l3.71-3.938a.75.75 0 111.08 1.04l-4.25 4.5a.75.75 0 01-1.08 0l-4.25-4.5a.75.75 0 01.02-1.06z" />
          </svg>
        </span>
      </Button>
      {expanded && (
        <div className="mt-4 space-y-4 text-sm">
          <AuditMetadata row={row} />
          {renderDataSection("Previous Data", row.old_values as Record<string, unknown> | null)}
          {renderDataSection("New Data", row.new_values as Record<string, unknown> | null)}
          {row.summary && (
            <div className="rounded-lg border border-edge bg-surface-muted p-4">
              <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">Summary</p>
              <p className="font-mono text-sm text-foreground whitespace-pre-wrap break-all">{row.summary}</p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function renderBmrInfo(enriched: EnrichedAuditLog) {
  const { bmr, customer, project } = enriched;
  if (!bmr) return null;
  return (
    <div className="space-y-3 rounded-lg border border-edge bg-surface-muted p-4">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted">BMR Context</p>
      <div className="grid gap-2 sm:grid-cols-2">
        <div>
          <span className="text-xs text-muted">BMR</span>
          <p className="font-medium text-foreground">#{bmr.bmrNumber}</p>
        </div>
        {bmr.customerName && (
          <div>
            <span className="text-xs text-muted">Customer</span>
            <p className="font-medium text-foreground">{bmr.customerName}</p>
          </div>
        )}
        {bmr.projectName && (
          <div>
            <span className="text-xs text-muted">Project</span>
            <p className="font-medium text-foreground">{bmr.projectName}</p>
          </div>
        )}
        {customer && !bmr.customerName && (
          <div>
            <span className="text-xs text-muted">Customer</span>
            <p className="font-medium text-foreground">{customer.fullName}</p>
          </div>
        )}
        {project && !bmr.projectName && (
          <div>
            <span className="text-xs text-muted">Project</span>
            <p className="font-medium text-foreground">{project.name}</p>
          </div>
        )}
      </div>
    </div>
  );
}

function renderPlotLinkInfo(enriched: EnrichedAuditLog, row: AuditLogRow) {
  const { property, bmr, project } = enriched;
  if (!property && !bmr) return null;

  const newValues = row.new_values as Record<string, unknown> | null;
  const bookingDate = newValues?.booking_date as string | undefined;
  const bookingAmount = newValues?.booking_amount as number | undefined;

  return (
    <div className="space-y-3 rounded-lg border border-edge bg-surface-muted p-4">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted">Plot Link</p>
      <div className="grid gap-2 sm:grid-cols-2">
        {bmr && (
          <div>
            <span className="text-xs text-muted">BMR</span>
            <p className="font-medium text-foreground">#{bmr.bmrNumber}</p>
          </div>
        )}
        {property && (
          <div>
            <span className="text-xs text-muted">Plot</span>
            <p className="font-medium text-foreground">{property.plotNumber}</p>
          </div>
        )}
        {project && (
          <div>
            <span className="text-xs text-muted">Project</span>
            <p className="font-medium text-foreground">{project.name}</p>
          </div>
        )}
        {property?.projectName && !project && (
          <div>
            <span className="text-xs text-muted">Project</span>
            <p className="font-medium text-foreground">{property.projectName}</p>
          </div>
        )}
        {bookingDate && (
          <div>
            <span className="text-xs text-muted">Booking Date</span>
            <p className="font-medium text-foreground">{formatDateSmart(bookingDate)}</p>
          </div>
        )}
        {bookingAmount != null && (
          <div>
            <span className="text-xs text-muted">Booking Amount</span>
            <p className="font-medium text-foreground">{formatTaka(bookingAmount)}</p>
          </div>
        )}
      </div>
    </div>
  );
}

function renderPaymentInfo(enriched: EnrichedAuditLog, row: AuditLogRow) {
  const { payment, bmr, customer } = enriched;
  if (!payment && !bmr && !customer) return null;

  const newValues = row.new_values as Record<string, unknown> | null;
  const allocations = (newValues?.plan as Array<{ type?: string; target_id?: string; amount?: number }> | undefined) ?? [];

  const allocationByType = new Map<string, { count: number; total: number; unitAmount: number }>();
  for (const alloc of allocations) {
    const type = alloc.type ?? "installment";
    const amount = alloc.amount ?? 0;
    const existing = allocationByType.get(type) ?? { count: 0, total: 0, unitAmount: amount };
    existing.count += 1;
    existing.total += amount;
    allocationByType.set(type, existing);
  }

  function humanizeType(type: string): string {
    switch (type.toUpperCase()) {
      case "INSTALLMENT":
        return "installment";
      case "BOOKING":
        return "booking";
      case "DEV_CHARGE":
        return "development charge";
      case "REFUND":
        return "refund";
      default:
        return type.toLowerCase().replace(/_/g, " ");
    }
  }

  const allocationSummary = allocationByType.size > 0
    ? Array.from(allocationByType.entries())
        .map(([type, data]) => {
          const label = humanizeType(type);
          const pluralLabel = data.count > 1 ? (label.endsWith("s") ? label : label + "s") : label;
          if (data.count > 1) {
            return `${data.count} ${pluralLabel} × ${formatTaka(data.unitAmount)} = ${formatTaka(data.total)}`;
          }
          return `${label.charAt(0).toUpperCase() + label.slice(1)}: ${formatTaka(data.total)}`;
        })
        .join(" · ")
    : undefined;

  return (
    <div className="space-y-3 rounded-lg border border-edge bg-surface-muted p-4">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted">Payment Details</p>
      <div className="grid gap-2 sm:grid-cols-2">
        {bmr && (
          <div>
            <span className="text-xs text-muted">BMR</span>
            <p className="font-medium text-foreground">#{bmr.bmrNumber}</p>
          </div>
        )}
        {customer && (
          <div>
            <span className="text-xs text-muted">Customer</span>
            <p className="font-medium text-foreground">{customer.fullName}</p>
          </div>
        )}
        {payment && (
          <>
            <div>
              <span className="text-xs text-muted">Amount</span>
              <p className="font-medium text-foreground">{formatTaka(payment.amount)}</p>
            </div>
            <div>
              <span className="text-xs text-muted">Method</span>
              <p className="font-medium text-foreground capitalize">{payment.method.toLowerCase()}</p>
            </div>
            <div>
              <span className="text-xs text-muted">Date</span>
              <p className="font-medium text-foreground">{formatDateSmart(payment.paymentDate)}</p>
            </div>
            {payment.receiptNumber && (
              <div>
                <span className="text-xs text-muted">Receipt</span>
                <p className="font-mono text-sm text-foreground">{payment.receiptNumber}</p>
              </div>
            )}
          </>
        )}
        {allocationSummary && (
          <div className="sm:col-span-2">
            <span className="text-xs text-muted">Allocation</span>
            <p className="font-medium text-foreground">{allocationSummary}</p>
          </div>
        )}
      </div>
    </div>
  );
}

function renderRefundInfo(enriched: EnrichedAuditLog) {
  const { refund, bmr, customer } = enriched;
  if (!refund && !bmr && !customer) return null;
  return (
    <div className="space-y-3 rounded-lg border border-edge bg-surface-muted p-4">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted">Refund Details</p>
      <div className="grid gap-2 sm:grid-cols-2">
        {bmr && (
          <div>
            <span className="text-xs text-muted">BMR</span>
            <p className="font-medium text-foreground">#{bmr.bmrNumber}</p>
          </div>
        )}
        {customer && (
          <div>
            <span className="text-xs text-muted">Customer</span>
            <p className="font-medium text-foreground">{customer.fullName}</p>
          </div>
        )}
        {refund && (
          <>
            <div>
              <span className="text-xs text-muted">Amount</span>
              <p className="font-medium text-foreground">{formatTaka(refund.amount)}</p>
            </div>
            <div>
              <span className="text-xs text-muted">Method</span>
              <p className="font-medium text-foreground capitalize">{refund.method.toLowerCase()}</p>
            </div>
            <div>
              <span className="text-xs text-muted">Date</span>
              <p className="font-medium text-foreground">{formatDateSmart(refund.refundDate)}</p>
            </div>
            <div>
              <span className="text-xs text-muted">Status</span>
              <p className="font-medium text-foreground capitalize">{refund.status.toLowerCase()}</p>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function renderOwnershipTransferInfo(enriched: EnrichedAuditLog) {
  const { ownershipTransfer, bmr, project } = enriched;
  if (!ownershipTransfer && !bmr && !project) return null;
  return (
    <div className="space-y-3 rounded-lg border border-edge bg-surface-muted p-4">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted">Ownership Transfer</p>
      <div className="grid gap-2 sm:grid-cols-2">
        {bmr && (
          <div>
            <span className="text-xs text-muted">BMR</span>
            <p className="font-medium text-foreground">#{bmr.bmrNumber}</p>
          </div>
        )}
        {project && (
          <div>
            <span className="text-xs text-muted">Project</span>
            <p className="font-medium text-foreground">{project.name}</p>
          </div>
        )}
        {ownershipTransfer && (
          <>
            {ownershipTransfer.fromCustomerName && (
              <div>
                <span className="text-xs text-muted">From</span>
                <p className="font-medium text-foreground">{ownershipTransfer.fromCustomerName}</p>
              </div>
            )}
            {ownershipTransfer.toCustomerName && (
              <div>
                <span className="text-xs text-muted">To</span>
                <p className="font-medium text-foreground">{ownershipTransfer.toCustomerName}</p>
              </div>
            )}
            <div>
              <span className="text-xs text-muted">Transfer Date</span>
              <p className="font-medium text-foreground">{formatDateSmart(ownershipTransfer.transferDate)}</p>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function renderDevChargeInfo(enriched: EnrichedAuditLog) {
  const { developmentCharge, bmr, customer } = enriched;
  if (!developmentCharge && !bmr && !customer) return null;
  return (
    <div className="space-y-3 rounded-lg border border-edge bg-surface-muted p-4">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted">Development Charge</p>
      <div className="grid gap-2 sm:grid-cols-2">
        {bmr && (
          <div>
            <span className="text-xs text-muted">BMR</span>
            <p className="font-medium text-foreground">#{bmr.bmrNumber}</p>
          </div>
        )}
        {customer && (
          <div>
            <span className="text-xs text-muted">Customer</span>
            <p className="font-medium text-foreground">{customer.fullName}</p>
          </div>
        )}
        {developmentCharge && (
          <>
            {developmentCharge.label && (
              <div>
                <span className="text-xs text-muted">Label</span>
                <p className="font-medium text-foreground">{developmentCharge.label}</p>
              </div>
            )}
            <div>
              <span className="text-xs text-muted">Amount Due</span>
              <p className="font-medium text-foreground">{formatTaka(developmentCharge.amountDue)}</p>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function renderInstallmentInfo(enriched: EnrichedAuditLog) {
  const { installment, bmr, customer } = enriched;
  if (!installment && !bmr && !customer) return null;
  return (
    <div className="space-y-3 rounded-lg border border-edge bg-surface-muted p-4">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted">Installment</p>
      <div className="grid gap-2 sm:grid-cols-2">
        {bmr && (
          <div>
            <span className="text-xs text-muted">BMR</span>
            <p className="font-medium text-foreground">#{bmr.bmrNumber}</p>
          </div>
        )}
        {customer && (
          <div>
            <span className="text-xs text-muted">Customer</span>
            <p className="font-medium text-foreground">{customer.fullName}</p>
          </div>
        )}
        {installment && (
          <>
            <div>
              <span className="text-xs text-muted">Installment No.</span>
              <p className="font-medium text-foreground">{installment.installmentNo}</p>
            </div>
            <div>
              <span className="text-xs text-muted">Amount</span>
              <p className="font-medium text-foreground">{formatTaka(installment.amount)}</p>
            </div>
            <div>
              <span className="text-xs text-muted">Paid</span>
              <p className="font-medium text-foreground">{formatTaka(installment.paidAmount)}</p>
            </div>
            <div>
              <span className="text-xs text-muted">Status</span>
              <StatusBadge status={installment.status} />
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function renderCustomerInfo(enriched: EnrichedAuditLog) {
  const { customer } = enriched;
  if (!customer) return null;
  return (
    <div className="space-y-3 rounded-lg border border-edge bg-surface-muted p-4">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted">Customer</p>
      <div className="grid gap-2 sm:grid-cols-2">
        <div>
          <span className="text-xs text-muted">Name</span>
          <p className="font-medium text-foreground">{customer.fullName}</p>
        </div>
      </div>
    </div>
  );
}

function renderProjectInfo(enriched: EnrichedAuditLog) {
  const { project } = enriched;
  if (!project) return null;
  return (
    <div className="space-y-3 rounded-lg border border-edge bg-surface-muted p-4">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted">Project</p>
      <div className="grid gap-2 sm:grid-cols-2">
        <div>
          <span className="text-xs text-muted">Name</span>
          <p className="font-medium text-foreground">{project.name}</p>
        </div>
      </div>
    </div>
  );
}

function renderPropertyInfo(enriched: EnrichedAuditLog) {
  const { property } = enriched;
  if (!property) return null;
  return (
    <div className="space-y-3 rounded-lg border border-edge bg-surface-muted p-4">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted">Property</p>
      <div className="grid gap-2 sm:grid-cols-2">
        <div>
          <span className="text-xs text-muted">Plot</span>
          <p className="font-medium text-foreground">{property.plotNumber}</p>
        </div>
        {property.projectName && (
          <div>
            <span className="text-xs text-muted">Project</span>
            <p className="font-medium text-foreground">{property.projectName}</p>
          </div>
        )}
      </div>
    </div>
  );
}

function renderBusinessContext(row: AuditLogRow, enriched: EnrichedAuditLog) {
  const entityType = row.entity_type;
  const action = row.action?.toUpperCase();

  switch (entityType) {
    case "bmr_accounts":
      if (action === "CREATE") return renderBmrInfo(enriched);
      return renderBmrInfo(enriched);
    case "bmr_properties":
      if (action === "CREATE") return renderPlotLinkInfo(enriched, row);
      return renderPlotLinkInfo(enriched, row);
    case "payments":
      return renderPaymentInfo(enriched, row);
    case "refunds":
      return renderRefundInfo(enriched);
    case "ownership_history":
      return renderOwnershipTransferInfo(enriched);
    case "development_charges":
      return renderDevChargeInfo(enriched);
    case "installments":
      return renderInstallmentInfo(enriched);
    case "customers":
      return renderCustomerInfo(enriched);
    case "projects":
      return renderProjectInfo(enriched);
    case "properties":
      return renderPropertyInfo(enriched);
    default:
      return null;
  }
}

function AuditDetailModal({
  row,
  actorMap,
  enriched,
  onClose,
}: {
  row: AuditLogRow;
  actorMap: Map<string, ProfileRow>;
  enriched: EnrichedAuditLog;
  onClose: () => void;
}) {
  const { activity, description } = transformAuditLog(row);

  return (
    <CenteredDialog open onClose={onClose} title="Audit Details" maxWidth="max-w-2xl">
      <div className="space-y-4 max-h-[70vh] overflow-y-auto">
        <div className="flex flex-col sm:flex-row sm:items-center gap-3">
          <span className="inline-flex items-center rounded-full bg-surface-muted px-2 py-0.5 text-xs font-medium text-foreground ring-1 ring-inset ring-edge">
            {activity}
          </span>
          <span className="text-sm text-muted whitespace-nowrap">{formatDateTime(row.created_at)}</span>
        </div>

        <div className="border-t border-edge pt-4 space-y-4">
          <div>
            <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">Description</p>
            <p className="text-sm text-foreground">{description ?? "—"}</p>
          </div>

          <div>
            <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">Performed By</p>
            <p className="text-sm text-foreground">{actorMap.get(row.actor_id ?? "")?.full_name ?? "system"}</p>
          </div>

          {renderBusinessContext(row, enriched)}

          <TechnicalDetails row={row} />
        </div>
      </div>
    </CenteredDialog>
  );
}

export function AuditLogsTable({ rows, actorMap, enrichment }: AuditLogsTableProps) {
  const [selectedRow, setSelectedRow] = useState<AuditLogRow | null>(null);

  const handleRowClick = (row: AuditLogRow) => {
    setSelectedRow(row);
  };

  const handleCloseDialog = () => {
    setSelectedRow(null);
  };

  return (
    <>
      <div className="overflow-hidden rounded-lg border border-edge bg-surface">
        {/* Desktop table, lg+ only. Mobile users get the card list below so
            Activity, Description and Performed By all stay visible instead of
            being hidden behind horizontal scrolling. */}
        <div className="hidden overflow-x-auto lg:block">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-edge bg-surface-muted text-left text-xs uppercase tracking-wide text-muted">
                <th scope="col" className="px-4 py-2.5">Time</th>
                <th scope="col" className="px-4 py-2.5">Activity</th>
                <th scope="col" className="px-4 py-2.5">Description</th>
                <th scope="col" className="px-4 py-2.5">Performed By</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-edge">
              {rows.map((r) => {
                const { activity, description } = transformAuditLog(r);
                const isSelected = selectedRow?.id === r.id;
                return (
                  <tr
                    key={r.id}
                    className={cn(
                      "hover:bg-surface-muted cursor-pointer transition-colors",
                      isSelected && "bg-accent-wash"
                    )}
                    onClick={() => handleRowClick(r)}
                  >
                    <td className="px-4 py-2.5 text-muted whitespace-nowrap">{formatDateTime(r.created_at)}</td>
                    <td className="px-4 py-2.5">
                      <span className="inline-flex items-center rounded-full bg-surface-muted px-2 py-0.5 text-xs font-medium text-foreground ring-1 ring-inset ring-edge">
                        {activity}
                      </span>
                    </td>
                    <td className="max-w-[480px] truncate px-4 py-2.5 text-muted">{description ?? "—"}</td>
                    <td className="px-4 py-2.5 text-muted">{actorMap.get(r.actor_id ?? "")?.full_name ?? "system"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Mobile card list, below lg. Mirrors the desktop columns so no audit
            detail (Activity, Description, Performed By) is hidden on small
            screens. Tapping the activity chip or Details opens the same modal
            as clicking a desktop row. */}
        <ul className="divide-y divide-edge-soft lg:hidden">
          {rows.map((r) => {
            const { activity, description } = transformAuditLog(r);
            const actorName = actorMap.get(r.actor_id ?? "")?.full_name ?? "system";
            return (
              <li key={r.id} className="px-4 py-3 sm:px-5">
                <div className="flex items-start justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => handleRowClick(r)}
                    aria-label={`View details for ${activity}`}
                    className="min-w-0 rounded-full bg-surface-muted px-2 py-0.5 text-left text-xs font-medium text-foreground ring-1 ring-inset ring-edge transition-colors hover:bg-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                  >
                    {activity}
                  </button>
                  <span className="mt-px shrink-0 text-xs text-muted whitespace-nowrap">{formatDateTime(r.created_at)}</span>
                </div>
                <dl className="mt-3 grid grid-cols-1 gap-x-4 gap-y-2.5 sm:grid-cols-2">
                  <div className="min-w-0">
                    <dt className="font-mono text-[10px] uppercase tracking-[0.6px] text-subtle">Description</dt>
                    <dd className="mt-0.5 break-words text-[12.5px] text-muted">{description ?? "—"}</dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="font-mono text-[10px] uppercase tracking-[0.6px] text-subtle">Performed By</dt>
                    <dd className="mt-0.5 break-words text-[12.5px] text-muted">{actorName}</dd>
                  </div>
                </dl>
                <div className="mt-3 flex flex-wrap items-center justify-end gap-2 border-t border-edge-soft pt-2.5">
                  <button
                    type="button"
                    onClick={() => handleRowClick(r)}
                    className="inline-flex h-9 items-center justify-center gap-1.5 rounded-[4px] border border-edge bg-surface px-3.5 text-[12.8px] font-medium leading-none text-muted transition-colors hover:bg-surface-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent btn-transition"
                  >
                    Details
                    <Icon name="arrow" className="h-3.5 w-3.5" />
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      </div>

      {selectedRow && (
        <AuditDetailModal
          row={selectedRow}
          actorMap={actorMap}
          enriched={enrichment.get(selectedRow.id) ?? {}}
          onClose={handleCloseDialog}
        />
      )}
    </>
  );
}