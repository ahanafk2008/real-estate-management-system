import { createClient } from "@/lib/supabase/server";
import type { Database } from "@/lib/supabase/types";
import { throwOnError } from "./common";

/**
 * Business report readers for the admin data export.
 *
 * Each reader produces ONE joined CSV report (business labels + already-joined
 * columns) that a business user can open directly in a spreadsheet — never a
 * raw normalized table dump. This layer is the only place that knows the
 * schema: the service orchestrates (auth + audit + zip) and the CSV module
 * only formats.
 *
 * Security model is unchanged: reads go through the same server-side Supabase
 * client and RLS gating as every other query in the app, the service still
 * calls requireAdmin() first, and no auth/session/security resources
 * (auth.users, profiles, sessions, ...) are ever touched.
 *
 * Financial figures come straight from stored columns or the trusted
 * v_bmr_ledger view — no application-side recalculation is introduced. The
 * only derived values are trivial "remaining = amount - paid" balances that
 * the database itself enforces (paid_amount <= amount) and the app already
 * surfaces everywhere.
 */

export type ExportRow = Record<string, unknown>;

export interface ExportColumn {
  /** Row key this column reads. */
  key: string;
  /** Business-friendly header written to the CSV file. */
  header: string;
}

export interface ExportReport {
  filename: string;
  columns: readonly ExportColumn[];
  rows: readonly ExportRow[];
}

type Supabase = Awaited<ReturnType<typeof createClient>>;
type LedgerRow = Database["public"]["Views"]["v_bmr_ledger"]["Row"];
// Projected row shapes returned by the project-select queries below — the
// typed Supabase client returns exactly the requested columns.
type CustomerRef = { id: string; full_name: string; phone: string | null };
type BmrRef = { id: string; bmr_number: string; customer_id: string };
type PaymentRef = { id: string; receipt_number: string | null };
type ProjectRef = { id: string; name: string };
type PropertyRef = { id: string; plot_number: string; size: number | null; price: number | null };
type BmrLinkRef = { id: string; bmr_id: string; property_id: string };

/** Rows fetched per page; keeps requests well under any PostgREST row cap. */
const PAGE_SIZE = 1000;
const MAX_PAGES = 500;
const ID_CHUNK_SIZE = 500;
/**
 * Reads every row of a paginated query using the same server-side Supabase
 * client and RLS gating as every other read in the application. Paginated so
 * large tables are exported completely.
 */
async function exhaustPages<T>(fetchPage: (from: number, to: number) => Promise<T[]>): Promise<T[]> {
  const rows: T[] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const from = page * PAGE_SIZE;
    const pageRows = await fetchPage(from, from + PAGE_SIZE - 1);
    if (pageRows.length === 0) break;
    rows.push(...pageRows);
    if (pageRows.length < PAGE_SIZE) break;
  }
  return rows;
}

/** Runs `fetchChunk` over `ids` in slices so `.in()` filters stay bounded. */
async function fetchInChunks<T>(ids: string[], fetchChunk: (chunk: string[]) => Promise<T[]>): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += ID_CHUNK_SIZE) {
    out.push(...(await fetchChunk(ids.slice(i, i + ID_CHUNK_SIZE))));
  }
  return out;
}

async function fetchCustomersByIds(supabase: Supabase, ids: string[]): Promise<CustomerRef[]> {
  if (ids.length === 0) return [];
  return fetchInChunks(ids, async (chunk) => {
    const { data, error } = await supabase.from("customers").select("id, full_name, phone").in("id", chunk);
    if (error) throwOnError(error);
    return data ?? [];
  });
}

async function fetchBmrsByIds(supabase: Supabase, ids: string[]): Promise<BmrRef[]> {
  if (ids.length === 0) return [];
  return fetchInChunks(ids, async (chunk) => {
    const { data, error } = await supabase.from("bmr_accounts").select("id, bmr_number, customer_id").in("id", chunk);
    if (error) throwOnError(error);
    return data ?? [];
  });
}

async function fetchPaymentsByIds(supabase: Supabase, ids: string[]): Promise<PaymentRef[]> {
  if (ids.length === 0) return [];
  return fetchInChunks(ids, async (chunk) => {
    const { data, error } = await supabase.from("payments").select("id, receipt_number").in("id", chunk);
    if (error) throwOnError(error);
    return data ?? [];
  });
}

/**
 * Resolves one display phone per customer: the primary customer_phone_numbers
 * row when one exists (ordered primary-first), otherwise nothing (the caller
 * falls back to the legacy customers.phone column).
 */
async function fetchPrimaryPhones(supabase: Supabase, customerIds: string[]): Promise<Map<string, string | null>> {
  const map = new Map<string, string | null>();
  if (customerIds.length === 0) return map;
  const phones = await fetchInChunks(customerIds, async (chunk) => {
    const { data, error } = await supabase
      .from("customer_phone_numbers")
      .select("customer_id, phone_number, is_primary, created_at")
      .in("customer_id", chunk)
      .order("is_primary", { ascending: false })
      .order("created_at");
    if (error) throwOnError(error);
    return data ?? [];
  });
  // Rows are ordered primary-first, so the first phone seen per customer wins.
  for (const phone of phones) {
    if (!map.has(phone.customer_id)) map.set(phone.customer_id, phone.phone_number);
  }
  return map;
}

function compareValues(a: unknown, b: unknown): number {
  if (typeof a === "number" && typeof b === "number") return a - b;
  return String(a ?? "").localeCompare(String(b ?? ""));
}

/** Returns a stable, business-friendly row order (BMR number first). */
function sortBy(rows: ExportRow[], primary: string, secondary?: string): ExportRow[] {
  const sorted = [...rows];
  sorted.sort((x, y) => {
    const cmp = compareValues(x[primary], y[primary]);
    return cmp !== 0 || !secondary ? cmp : compareValues(x[secondary], y[secondary]);
  });
  return sorted;
}

/**
 * customers.csv — one row per customer record.
 *
 * Soft-deleted customers are excluded: the trash/recovery area owns those
 * rows. Financial reports below remain complete regardless, because financial
 * children are permanent history (never soft-deleted).
 */
export async function readCustomersReport(): Promise<ExportReport> {
  const supabase = await createClient();

  const customers = await exhaustPages(async (from, to) => {
    const { data, error } = await supabase
      .from("customers")
      .select("id, full_name, phone, email, address, status")
      .is("deleted_at", null)
      .order("id")
      .range(from, to);
    if (error) throwOnError(error);
    return data ?? [];
  });

  const customerIds = customers.map((c) => c.id);
  const primaryPhones = await fetchPrimaryPhones(supabase, customerIds);
  const phoneById = new Map<string, string | null>(customers.map((c) => [c.id, c.phone] as const));
  for (const [customerId, phone] of primaryPhones) {
    if (phone) phoneById.set(customerId, phone);
  }

  const rows: ExportRow[] = customers.map((c) => ({
    customer_id: c.id,
    customer_name: c.full_name,
    phone: phoneById.get(c.id) ?? "",
    email: c.email,
    address: c.address,
    status: c.status,
  }));

  return {
    filename: "customers.csv",
    columns: [
      { key: "customer_id", header: "customer id" },
      { key: "customer_name", header: "customer name" },
      { key: "phone", header: "phone" },
      { key: "email", header: "email" },
      { key: "address", header: "address" },
      { key: "status", header: "status" },
    ],
    rows,
  };
}

/**
 * bmr-sales.csv — complete booking/sales report, one row per BMR per linked
 * plot (a BMR with no linked plot yet still appears once, with empty plot
 * columns, so every booking is visible). Contract value is the trusted
 * v_bmr_ledger.total_payable — the same figure the UI shows as
 * "Contract value"; installment terms come from bmr_accounts.
 */
export async function readBmrSalesReport(): Promise<ExportReport> {
  const supabase = await createClient();

  const ledgers: LedgerRow[] = await exhaustPages(async (from, to) => {
    const { data, error } = await supabase.from("v_bmr_ledger").select("*").order("bmr_number").range(from, to);
    if (error) throwOnError(error);
    return data ?? [];
  });

  const bmrIds = ledgers.map((l) => l.bmr_id);
  const customerIds = [...new Set(ledgers.map((l) => l.customer_id))];
  const projectIds = [...new Set(ledgers.map((l) => l.project_id))];

  const customers = await fetchCustomersByIds(supabase, customerIds);
  const customerNameById = new Map(customers.map((c) => [c.id, c.full_name] as const));
  const phoneById = new Map<string, string | null>(customers.map((c) => [c.id, c.phone] as const));
  for (const [customerId, phone] of await fetchPrimaryPhones(supabase, customerIds)) {
    if (phone) phoneById.set(customerId, phone);
  }

  const projects = await fetchInChunks(projectIds, async (chunk) => {
    const { data, error } = await supabase.from("projects").select("id, name").in("id", chunk);
    if (error) throwOnError(error);
    return data ?? [];
  });
  const projectNameById = new Map(projects.map((p) => [p.id, p.name] as const));

  const links = await fetchInChunks(bmrIds, async (chunk) => {
    const { data, error } = await supabase
      .from("bmr_properties")
      .select("id, bmr_id, property_id")
      .in("bmr_id", chunk)
      .order("created_at")
      .order("id");
    if (error) throwOnError(error);
    return data ?? [];
  });

  const propertyIds = [...new Set(links.map((l) => l.property_id))];
  const properties = await fetchInChunks(propertyIds, async (chunk) => {
    const { data, error } = await supabase
      .from("properties")
      .select("id, plot_number, size, price")
      .in("id", chunk);
    if (error) throwOnError(error);
    return data ?? [];
  });
  const propertyById = new Map<string, PropertyRef>(properties.map((p) => [p.id, p] as const));

  const linksByBmr = new Map<string, BmrLinkRef[]>();
  for (const link of links) {
    const list = linksByBmr.get(link.bmr_id);
    if (list) {
      list.push(link);
    } else {
      linksByBmr.set(link.bmr_id, [link]);
    }
  }

  const rows: ExportRow[] = [];
  for (const ledger of ledgers) {
    const customerName = customerNameById.get(ledger.customer_id) ?? "";
    const customerPhone = phoneById.get(ledger.customer_id) ?? "";
    const projectName = projectNameById.get(ledger.project_id) ?? "";
    const linksForBmr = linksByBmr.get(ledger.bmr_id);
    const base = {
      bmr_number: ledger.bmr_number,
      customer_name: customerName,
      customer_phone: customerPhone,
      project_name: projectName,
      booking_status: ledger.bmr_status,
      installment_count: ledger.installment_count,
      installment_amount: ledger.installment_amount,
      total_contract_value: ledger.total_payable,
    };

    if (!linksForBmr || linksForBmr.length === 0) {
      rows.push({
        ...base,
        plot_number: "",
        plot_size: null,
        plot_price: null,
      });
      continue;
    }

    for (const link of linksForBmr) {
      const property = propertyById.get(link.property_id);
      rows.push({
        ...base,
        plot_number: property?.plot_number ?? "",
        plot_size: property?.size ?? null,
        plot_price: property?.price ?? null,
      });
    }
  }

  return {
    filename: "bmr-sales.csv",
    columns: [
      { key: "bmr_number", header: "BMR number" },
      { key: "customer_name", header: "Customer name" },
      { key: "customer_phone", header: "Customer phone" },
      { key: "project_name", header: "Project name" },
      { key: "plot_number", header: "Plot number" },
      { key: "plot_size", header: "Plot size" },
      { key: "plot_price", header: "Plot price" },
      { key: "booking_status", header: "Booking status" },
      { key: "installment_count", header: "Installment count" },
      { key: "installment_amount", header: "Installment amount" },
      { key: "total_contract_value", header: "Total contract value" },
    ],
    rows,
  };
}

/**
 * installments.csv — one row per installment. The system deliberately has no
 * installment due dates (REQ 5), so the Due date column is always empty.
 */
export async function readInstallmentsReport(): Promise<ExportReport> {
  const supabase = await createClient();

  const installments = await exhaustPages(async (from, to) => {
    const { data, error } = await supabase
      .from("installments")
      .select("id, bmr_id, installment_no, amount, paid_amount, status")
      .order("id")
      .range(from, to);
    if (error) throwOnError(error);
    return data ?? [];
  });

  const bmrIds = [...new Set(installments.map((i) => i.bmr_id))];
  const bmrs = await fetchBmrsByIds(supabase, bmrIds);
  const bmrById = new Map(bmrs.map((b) => [b.id, b] as const));
  const customers = await fetchCustomersByIds(supabase, [...new Set(bmrs.map((b) => b.customer_id))]);
  const customerNameById = new Map(customers.map((c) => [c.id, c.full_name] as const));

  const rows: ExportRow[] = installments.map((installment) => {
    const bmr = bmrById.get(installment.bmr_id);
    return {
      bmr_number: bmr?.bmr_number,
      customer_name: bmr ? customerNameById.get(bmr.customer_id) ?? "" : "",
      installment_number: installment.installment_no,
      due_amount: installment.amount,
      paid_amount: installment.paid_amount,
      remaining_amount: installment.amount - installment.paid_amount,
      status: installment.status,
      due_date: null,
    };
  });

  return {
    filename: "installments.csv",
    columns: [
      { key: "bmr_number", header: "BMR number" },
      { key: "customer_name", header: "Customer name" },
      { key: "installment_number", header: "Installment number" },
      { key: "due_amount", header: "Due amount" },
      { key: "paid_amount", header: "Paid amount" },
      { key: "remaining_amount", header: "Remaining amount" },
      { key: "status", header: "Status" },
      { key: "due_date", header: "Due date" },
    ],
    rows: sortBy(rows, "bmr_number", "installment_number"),
  };
}

/** payments.csv — one row per payment ledger entry. */
export async function readPaymentsReport(): Promise<ExportReport> {
  const supabase = await createClient();

  const payments = await exhaustPages(async (from, to) => {
    const { data, error } = await supabase
      .from("payments")
      .select("id, bmr_id, receipt_number, amount, payment_date, method, status, notes")
      .order("id")
      .range(from, to);
    if (error) throwOnError(error);
    return data ?? [];
  });

  const bmrIds = [...new Set(payments.map((p) => p.bmr_id))];
  const bmrs = await fetchBmrsByIds(supabase, bmrIds);
  const bmrById = new Map(bmrs.map((b) => [b.id, b] as const));
  const customers = await fetchCustomersByIds(supabase, [...new Set(bmrs.map((b) => b.customer_id))]);
  const customerNameById = new Map(customers.map((c) => [c.id, c.full_name] as const));

  const rows: ExportRow[] = payments.map((payment) => {
    const bmr = bmrById.get(payment.bmr_id);
    return {
      receipt_number: payment.receipt_number,
      customer_name: bmr ? customerNameById.get(bmr.customer_id) ?? "" : "",
      bmr_number: bmr?.bmr_number,
      payment_date: payment.payment_date,
      amount: payment.amount,
      payment_method: payment.method,
      payment_status: payment.status,
      notes: payment.notes,
    };
  });

  return {
    filename: "payments.csv",
    columns: [
      { key: "receipt_number", header: "Receipt number" },
      { key: "customer_name", header: "Customer name" },
      { key: "bmr_number", header: "BMR number" },
      { key: "payment_date", header: "Payment date" },
      { key: "amount", header: "Amount" },
      { key: "payment_method", header: "Payment method" },
      { key: "payment_status", header: "Payment status" },
      { key: "notes", header: "Notes" },
    ],
    rows: sortBy(rows, "bmr_number", "payment_date"),
  };
}

/** development-charges.csv — one row per development charge. */
export async function readDevChargesReport(): Promise<ExportReport> {
  const supabase = await createClient();

  const devCharges = await exhaustPages(async (from, to) => {
    const { data, error } = await supabase
      .from("development_charges")
      .select("id, bmr_id, label, amount_due, paid_amount, status")
      .order("id")
      .range(from, to);
    if (error) throwOnError(error);
    return data ?? [];
  });

  const bmrIds = [...new Set(devCharges.map((d) => d.bmr_id))];
  const bmrs = await fetchBmrsByIds(supabase, bmrIds);
  const bmrById = new Map(bmrs.map((b) => [b.id, b] as const));
  const customers = await fetchCustomersByIds(supabase, [...new Set(bmrs.map((b) => b.customer_id))]);
  const customerNameById = new Map(customers.map((c) => [c.id, c.full_name] as const));

  const rows: ExportRow[] = devCharges.map((charge) => {
    const bmr = bmrById.get(charge.bmr_id);
    return {
      bmr_number: bmr?.bmr_number,
      customer_name: bmr ? customerNameById.get(bmr.customer_id) ?? "" : "",
      charge_name: charge.label,
      amount_due: charge.amount_due,
      paid_amount: charge.paid_amount,
      remaining_amount: charge.amount_due - charge.paid_amount,
      status: charge.status,
    };
  });

  return {
    filename: "development-charges.csv",
    columns: [
      { key: "bmr_number", header: "BMR number" },
      { key: "customer_name", header: "Customer name" },
      { key: "charge_name", header: "Charge type/name" },
      { key: "amount_due", header: "Amount due" },
      { key: "paid_amount", header: "Paid amount" },
      { key: "remaining_amount", header: "Remaining amount" },
      { key: "status", header: "Status" },
    ],
    rows: sortBy(rows, "bmr_number", "charge_name"),
  };
}

/** registration-charges.csv — one row per registration charge. */
export async function readRegistrationChargesReport(): Promise<ExportReport> {
  const supabase = await createClient();

  const regCharges = await exhaustPages(async (from, to) => {
    const { data, error } = await supabase
      .from("registration_charges")
      .select("id, bmr_id, charge_type, amount, paid_amount, due_date, status")
      .order("id")
      .range(from, to);
    if (error) throwOnError(error);
    return data ?? [];
  });

  const bmrIds = [...new Set(regCharges.map((r) => r.bmr_id))];
  const bmrs = await fetchBmrsByIds(supabase, bmrIds);
  const bmrById = new Map(bmrs.map((b) => [b.id, b] as const));
  const customers = await fetchCustomersByIds(supabase, [...new Set(bmrs.map((b) => b.customer_id))]);
  const customerNameById = new Map(customers.map((c) => [c.id, c.full_name] as const));

  const rows: ExportRow[] = regCharges.map((charge) => {
    const bmr = bmrById.get(charge.bmr_id);
    return {
      bmr_number: bmr?.bmr_number,
      customer_name: bmr ? customerNameById.get(bmr.customer_id) ?? "" : "",
      charge_type: charge.charge_type,
      amount: charge.amount,
      paid_amount: charge.paid_amount,
      remaining_amount: charge.amount - charge.paid_amount,
      due_date: charge.due_date,
      status: charge.status,
    };
  });

  return {
    filename: "registration-charges.csv",
    columns: [
      { key: "bmr_number", header: "BMR number" },
      { key: "customer_name", header: "Customer name" },
      { key: "charge_type", header: "Charge type" },
      { key: "amount", header: "Amount" },
      { key: "paid_amount", header: "Paid amount" },
      { key: "remaining_amount", header: "Remaining amount" },
      { key: "due_date", header: "Due date" },
      { key: "status", header: "Status" },
    ],
    rows: sortBy(rows, "bmr_number", "charge_type"),
  };
}

/** refunds.csv — one row per refund, with the refunded payment's receipt. */
export async function readRefundsReport(): Promise<ExportReport> {
  const supabase = await createClient();

  const refunds = await exhaustPages(async (from, to) => {
    const { data, error } = await supabase
      .from("refunds")
      .select("id, bmr_id, payment_id, amount, refund_date, method, reason, status")
      .order("id")
      .range(from, to);
    if (error) throwOnError(error);
    return data ?? [];
  });

  const bmrIds = [...new Set(refunds.map((r) => r.bmr_id))];
  const paymentIds = [...new Set(refunds.map((r) => r.payment_id))];
  const bmrs = await fetchBmrsByIds(supabase, bmrIds);
  const bmrById = new Map(bmrs.map((b) => [b.id, b] as const));
  const customers = await fetchCustomersByIds(supabase, [...new Set(bmrs.map((b) => b.customer_id))]);
  const customerNameById = new Map(customers.map((c) => [c.id, c.full_name] as const));
  const payments = await fetchPaymentsByIds(supabase, paymentIds);
  const receiptById = new Map(payments.map((p) => [p.id, p.receipt_number] as const));

  const rows: ExportRow[] = refunds.map((refund) => {
    const bmr = bmrById.get(refund.bmr_id);
    return {
      refund_id: refund.id,
      customer_name: bmr ? customerNameById.get(bmr.customer_id) ?? "" : "",
      bmr_number: bmr?.bmr_number,
      original_payment_receipt: receiptById.get(refund.payment_id),
      refund_amount: refund.amount,
      refund_date: refund.refund_date,
      method: refund.method,
      reason: refund.reason,
      status: refund.status,
    };
  });

  return {
    filename: "refunds.csv",
    columns: [
      { key: "refund_id", header: "Refund ID" },
      { key: "customer_name", header: "Customer name" },
      { key: "bmr_number", header: "BMR number" },
      { key: "original_payment_receipt", header: "Original payment receipt" },
      { key: "refund_amount", header: "Refund amount" },
      { key: "refund_date", header: "Refund date" },
      { key: "method", header: "Method" },
      { key: "reason", header: "Reason" },
      { key: "status", header: "Status" },
    ],
    rows: sortBy(rows, "bmr_number", "refund_date"),
  };
}