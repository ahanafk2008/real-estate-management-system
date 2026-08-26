"use client";

import { useUserDateFormatter } from "@/utils/user-format";
import type { Database } from "@/lib/supabase/types";

type AuditLogRow = Database["public"]["Tables"]["audit_logs"]["Row"];

const ACTION_LABEL: Record<string, string> = {
  CREATE: "Created",
  CANCEL: "Cancelled",
  BOUNCE: "Bounced",
  REVERSE: "Reversed",
  REFUND: "Refunded",
  TRANSFER: "Transferred",
  REMOVE: "Removed",
  PAYMENT_EDIT: "Edited payment",
  STATUS_CHANGE: "Status changed",
};

const ENTITY_LABEL: Record<string, string> = {
  bmr_accounts: "BMR",
  payments: "Payment",
  payment_allocations: "Allocation",
  refunds: "Refund",
  refund_allocations: "Refund line",
  customers: "Customer",
  projects: "Project",
  properties: "Property",
  bmr_properties: "Plot link",
  ownership_history: "Ownership",
  customer_documents: "Document",
  bmr_documents: "Document",
  nominees: "Nominee",
  development_charges: "Development charge",
  installments: "Installment",
  land_registrations: "Land registration",
  deleted_records: "Trash",
  audit_logs: "Audit",
};

function humanize(value: string | null | undefined): string {
  if (!value) return "Activity";
  const cleaned = value.replace(/[_-]+/g, " ").trim();
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

function describe(row: AuditLogRow): { title: string; meta: string } {
  const summary = row.summary?.trim();
  if (summary) {
    return { title: summary, meta: `${humanize(row.action)} · ${ENTITY_LABEL[row.entity_type] ?? humanize(row.entity_type)}` };
  }
  return {
    title: `${ACTION_LABEL[row.action] ?? humanize(row.action)} ${ENTITY_LABEL[row.entity_type] ?? humanize(row.entity_type)}`,
    meta: `${row.action} · ${row.entity_type}`,
  };
}

export function ActivityTimeline({ rows }: { rows: AuditLogRow[] }) {
  const { formatDateTime } = useUserDateFormatter();

  if (rows.length === 0) {
    return <p className="text-sm text-muted">No activity recorded yet.</p>;
  }

  return (
    <ol className="relative">
      <span className="absolute left-[7px] top-2 bottom-2 w-px bg-edge" aria-hidden />
      {rows.map((row) => {
        const { title, meta } = describe(row);
        return (
          <li key={row.id} className="relative flex items-start gap-3 py-2.5">
            <span
              className="mt-1.5 inline-block h-2 w-2 shrink-0 rounded-full bg-accent ring-4 ring-surface"
              aria-hidden
            />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium text-foreground">{title}</p>
              <p className="mt-0.5 text-xs text-muted">{meta}</p>
            </div>
            <time
              dateTime={row.created_at}
              className="shrink-0 text-right text-xs tabular-nums text-muted"
            >
              {formatDateTime(row.created_at)}
            </time>
          </li>
        );
      })}
    </ol>
  );
}
