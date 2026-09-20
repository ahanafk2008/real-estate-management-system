/**
 * Pure display mapping for the activity history (Batch 4U).
 *
 * The same audit rows power two surfaces: the per-record timeline ("Activity"
 * section on the customer / BMR / plot / payment / land registration detail
 * pages) and the ADMIN company activity feed (/activity). Both must render the
 * same vocabulary so one action reads identically everywhere.
 *
 * The database has recorded the actor id, action, entity, summary and the
 * before/after values since 00010/00024; this module only decides how they
 * read. Raw database JSON never reaches the UI: labels are humanized from the
 * action/entity vocabulary and change details are pre-formatted key/value
 * pairs. Column names are rendered via a shared dictionary — unknown columns
 * degrade to a spaced-out title-case, never raw snake_case.
 */

import type { AuditLogRow } from "@/lib/repositories/audit.repository";

/** One renderable event on a timeline / feed. */
export interface ActivityEntry {
  id: string;
  /** Machine action (CREATE, UPDATE, RECORD_PAYMENT, ...). */
  action: string;
  /** Humanized action label, e.g. "Created BMR". */
  actionLabel: string;
  /** Tone driving the event icon: success (green), info (blue), warning (amber), danger (red), neutral. */
  tone: "success" | "info" | "warning" | "danger" | "neutral";
  /** Human name of the actor — resolved from v_profile_directory, never a UUID. */
  actorId: string | null;
  actorName: string;
  actorRole: string | null;
  createdAt: string;
  /** Which record the event is about, with a humanized type label. */
  entityType: string;
  entityLabel: string;
  entityId: string;
  /** The readable summary stored at write time (already human language). */
  summary: string | null;
  /** Pre-formatted "changed" key/value pairs (new value keyed). */
  changed: { key: string; label: string; old: string | null; new: string | null }[];
  /** True when this row is the record the timeline is attached to. */
  isPrimary: boolean;
  /** Structured cross-links, rendered as inline links where available. */
  links: {
    bmrId: string | null;
    customerId: string | null;
    propertyId: string | null;
    paymentId: string | null;
    refundId: string | null;
  };
}

/** Actions that open or close the lifecycle of a record. */
const TONE_SUCCESS = new Set([
  "CREATE",
  "CREATE_BMR",
  "CREATE_CUSTOMER",
  "CREATE_PROPERTY",
  "CREATE_PROJECT",
  "CREATE_LAND_REGISTRATION",
  "RECORD_PAYMENT",
  "RESTORE",
  "APPROVE_REFUND",
  "APPROVE_SETTLEMENT",
  "SETTLE_BMR",
  "COMPLETE_SETTLEMENT",
]);

/** Corrections and adjustments — information, not a lifecycle event. */
const TONE_INFO = new Set([
  "UPDATE",
  "UPDATE_BMR",
  "UPDATE_CUSTOMER",
  "UPDATE_PAYMENT",
  "UPDATE_PROPERTY",
  "UPDATE_PROJECT",
  "UPDATE_PROFILE",
  "REGENERATE_INSTALLMENTS",
  "EDIT_INSTALLMENT",
  "EDIT_PAYMENT",
  "EDIT_DEV_CHARGE",
  "EDIT_REGISTRATION_CHARGE",
  "EDIT_DEVELOPMENT_CHARGE",
  "APPLY_ALLOCATION_PLAN",
  "REBUILD_BMR_CACHES",
  "LINK_PLOT",
  "UNLINK_PLOT",
  "TRANSFER_OWNERSHIP",
  "REFUND_APPROVED",
  "CORRECT_BMR_FINANCIALS",
  "REFRESH_LEDGER",
  "REFRESH",
]);

const TONE_WARNING = new Set([
  "BOUNCE_CHEQUE",
  "CANCEL",
  "CANCEL_BMR",
  "CANCEL_PAYMENT",
  "CANCEL_REFUND",
  "CANCEL_LAND_REGISTRATION",
  "VOID_REGISTRATION_CHARGE",
  "MFA_RESET",
]);

const TONE_DANGER = new Set([
  "DELETE",
  "DELETE_RECORD",
  "REMOVE",
  "REFUND",
  "REFUND_PAYMENT",
  "REMOVE_BMR_DOCUMENT",
  "REMOVE_CUSTOMER",
  "REMOVE_CUSTOMER_DOCUMENT",
  "REMOVE_PROJECT",
  "REMOVE_PROPERTY",
  "REMOVE_STAFF",
]);

const ENTITY_LABELS: Record<string, string> = {
  bmr_accounts: "BMR",
  bmr_properties: "BMR plot link",
  bmr_documents: "BMR document",
  customers: "Customer",
  customer_documents: "Customer document",
  customer_phone_numbers: "Customer phone",
  nominees: "Nominee",
  ownership_history: "Ownership",
  payments: "Payment",
  payment_allocations: "Payment allocation",
  installments: "Installment",
  development_charges: "Development charge",
  registration_charges: "Registration charge",
  refunds: "Refund",
  properties: "Plot",
  projects: "Project",
  land_registrations: "Land registration",
  land_registration_plots: "Land identifier",
  profiles: "Profile",
  deleted_records: "Deleted record",
};

/** Record vocabulary → suffix for action humanization ("Created BMR" etc.). */
const ACTION_NOUNS: Record<string, string> = {
  CREATE_BMR: "Created BMR",
  CREATE_CUSTOMER: "Created customer",
  CREATE_PROPERTY: "Created plot",
  CREATE_PROJECT: "Created project",
  CREATE_LAND_REGISTRATION: "Created land registration",
  UPDATE_BMR: "Updated BMR",
  UPDATE_CUSTOMER: "Updated customer",
  UPDATE_PAYMENT: "Updated payment",
  UPDATE_PROPERTY: "Updated plot",
  UPDATE_PROJECT: "Updated project",
  UPDATE_PROFILE: "Updated profile",
  RECORD_PAYMENT: "Recorded payment",
  EDIT_INSTALLMENT: "Edited installment",
  EDIT_PAYMENT: "Edited payment",
  EDIT_DEV_CHARGE: "Edited development charge",
  EDIT_DEVELOPMENT_CHARGE: "Edited development charge",
  EDIT_REGISTRATION_CHARGE: "Edited registration charge",
  REFUND_PAYMENT: "Refunded payment",
  CANCEL_BMR: "Cancelled BMR",
  CANCEL_PAYMENT: "Cancelled payment",
  CANCEL_REFUND: "Cancelled refund",
  CANCEL_LAND_REGISTRATION: "Cancelled land registration",
  DELETE_RECORD: "Deleted record",
  SETTLE_BMR: "Settled BMR",
  APPROVE_SETTLEMENT: "Approved settlement",
  COMPLETE_SETTLEMENT: "Completed settlement",
  APPROVE_REFUND: "Approved refund",
  REFUND_APPROVED: "Approved refund",
  BOUNCE_CHEQUE: "Bounced cheque",
  VOID_REGISTRATION_CHARGE: "Voided registration charge",
  LINK_PLOT: "Linked plot",
  UNLINK_PLOT: "Unlinked plot",
  TRANSFER_OWNERSHIP: "Transferred ownership",
  REGENERATE_INSTALLMENTS: "Regenerated installments",
  APPLY_ALLOCATION_PLAN: "Applied allocation plan",
  CORRECT_BMR_FINANCIALS: "Corrected BMR financials",
  REBUILD_BMR_CACHES: "Rebuilt BMR caches",
  REFRESH_LEDGER: "Refreshed ledger",
  CREATE: "Created",
  UPDATE: "Updated",
  REMOVE: "Removed",
};

/** Column-name dictionary for the change diff (snake_case → readable label). */
const COLUMN_LABELS: Record<string, string> = {
  full_name: "Name",
  nid: "NID",
  email: "Email",
  father_name: "Father",
  mother_name: "Mother",
  date_of_birth: "Date of birth",
  address: "Address",
  profession: "Profession",
  phone_number: "Phone number",
  status: "Status",
  amount: "Amount",
  paid_amount: "Paid amount",
  due_amount: "Due amount",
  installment_amount: "Installment amount",
  installment_count: "Installment count",
  installment_no: "Installment no",
  remaining: "Remaining",
  total_paid: "Total paid",
  booking_money_amount: "Booking money",
  booking_money_received: "Booking money received",
  booking_date: "Booking date",
  bmr_number: "BMR number",
  plot_number: "Plot number",
  size: "Size",
  size_unit: "Size unit",
  price: "Price",
  payment_date: "Payment date",
  method: "Method",
  receipt_number: "Receipt number",
  notes: "Notes",
  reason: "Reason",
  refund_date: "Refund date",
  deed_number: "Deed number",
  registration_date: "Registration date",
  registration_type: "Registration type",
  total_deed_value: "Total deed value",
  mouza: "Mouza",
  khatian: "Khatian",
  dag_number: "Dag",
  due_date: "Due date",
  amount_due: "Amount due",
  label: "Label",
  charge_type: "Charge type",
  name: "Name",
  original_filename: "File",
  document_type: "Document type",
  document_date: "Document date",
  version: "Version",
  cancelled_reason: "Cancellation reason",
  cancel_reason: "Cancellation reason",
  bounced_reason: "Bounce reason",
  owner_customer_id: "Owner",
};

/**
 * Format a stored JSON value for display: booleans, numbers and ISO dates are
 * humanized; complex values are summarized rather than dumped.
 */
function formatValue(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "number") return value.toLocaleString("en-US");
  if (typeof value === "string") {
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value)) {
      const d = new Date(value);
      if (!Number.isNaN(d.getTime())) {
        return d.toLocaleString("en-GB", {
          day: "2-digit",
          month: "short",
          year: "numeric",
          hour: "2-digit",
          minute: "2-digit",
        });
      }
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
    return value.length > 120 ? `${value.slice(0, 117)}…` : value;
  }
  return "Updated"; // objects/arrays: summarized, never raw JSON
}

function columnLabel(key: string): string {
  return COLUMN_LABELS[key] ?? key.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

function isUuid(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

/**
 * Build renderable entries from audit rows + a resolved actor-name map.
 * `primaryKey` marks which entity id is the timeline's subject row (its events
 * get the "on this record" emphasis); pass undefined for the company feed.
 */
export function buildActivityEntries(
  rows: AuditLogRow[],
  actorNames: Map<string, { full_name: string; role: string }>,
  primaryKey?: string
): ActivityEntry[] {
  return rows.map((row) => {
    const oldValues = (row.old_values ?? null) as Record<string, unknown> | null;
    const newValues = (row.new_values ?? null) as Record<string, unknown> | null;
    const changed: ActivityEntry["changed"] = [];
    const keys = new Set<string>([...Object.keys(oldValues ?? {}), ...Object.keys(newValues ?? {})]);
    for (const key of keys) {
      changed.push({
        key,
        label: columnLabel(key),
        old: formatValue(oldValues?.[key]),
        new: formatValue(newValues?.[key]),
      });
    }

    const actor = row.actor_id ? actorNames.get(row.actor_id) : undefined;
    const refIds = {
      bmrId: pickId(newValues, ["bmr_id"]),
      customerId: pickId(newValues, ["customer_id", "owner_customer_id"]),
      propertyId: pickId(newValues, ["property_id"]),
      paymentId: pickId(newValues, ["payment_id"]),
      refundId: pickId(newValues, ["refund_id"]),
    };

    return {
      id: row.id,
      action: row.action,
      actionLabel: humanizeAction(row.action),
      tone: toneFor(row.action),
      actorId: row.actor_id,
      actorName: actor?.full_name ?? "System",
      actorRole: actor?.role ?? null,
      createdAt: row.created_at,
      entityType: row.entity_type,
      entityLabel: entityLabel(row.entity_type),
      entityId: row.entity_id,
      summary: row.summary,
      changed,
      isPrimary: primaryKey ? row.entity_id === primaryKey : false,
      links: {
        bmrId: row.entity_type === "bmr_accounts" ? row.entity_id : refIds.bmrId,
        customerId: row.entity_type === "customers" ? row.entity_id : refIds.customerId,
        propertyId: row.entity_type === "properties" ? row.entity_id : refIds.propertyId,
        paymentId: row.entity_type === "payments" ? row.entity_id : refIds.paymentId,
        refundId: row.entity_type === "refunds" ? row.entity_id : refIds.refundId,
      },
    };
  });
}

/**
 * Group entries by calendar day (local time), newest first — the feed/timeline
 * section headers ("Today", "Yesterday", "17 Sep 2026").
 */
export function groupActivityByDay(
  entries: ActivityEntry[]
): { key: string; label: string; entries: ActivityEntry[] }[] {
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const startOfYesterday = new Date(startOfToday);
  startOfYesterday.setDate(startOfToday.getDate() - 1);

  const groups = new Map<string, { label: string; entries: ActivityEntry[] }>();
  for (const e of entries) {
    const d = new Date(e.createdAt);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    let label: string;
    if (d >= startOfToday) label = "Today";
    else if (d >= startOfYesterday) label = "Yesterday";
    else label = d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
    const g = groups.get(key) ?? { label, entries: [] };
    g.entries.push(e);
    groups.set(key, g);
  }
  return [...groups.entries()].map(([key, g]) => ({ key, label: g.label, entries: g.entries }));
}

/** Pick the first UUID-typed display id from stored JSON values. */
function pickId(values: Record<string, unknown> | null, keys: string[]): string | null {
  if (!values) return null;
  for (const k of keys) {
    if (isUuid(values[k])) return values[k] as string;
  }
  return null;
}

/** Humanize a machine action using the ACTION_NOUNS table, with fallback. */
export function humanizeAction(action: string): string {
  if (ACTION_NOUNS[action]) return ACTION_NOUNS[action];
  const spaced = action.replace(/_/g, " ").toLowerCase();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

export function entityLabel(entityType: string): string {
  return ENTITY_LABELS[entityType] ?? entityType.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

export function toneFor(action: string): ActivityEntry["tone"] {
  if (TONE_SUCCESS.has(action)) return "success";
  if (TONE_WARNING.has(action)) return "warning";
  if (TONE_DANGER.has(action)) return "danger";
  if (TONE_INFO.has(action)) return "info";
  return "neutral";
}

