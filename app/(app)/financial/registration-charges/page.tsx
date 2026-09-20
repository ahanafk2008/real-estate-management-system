import Link from "next/link";
import { requireStaff } from "@/lib/server/auth";
import { capabilitiesFor } from "@/lib/permissions";
import {
  listRegistrationChargesPaged,
  searchRegistrationCharges,
  type RegistrationChargeRow,
} from "@/lib/repositories/registrationCharge.repository";
import { getBmrsByIds, type BmrRow } from "@/lib/repositories/bmr.repository";
import { getCustomersByIds } from "@/lib/repositories/customer.repository";
import {
  registrationChargePaymentState,
  registrationChargeOutstanding,
  registrationChargeTypeLabel,
} from "@/lib/registrations/display";
import { PageHeader, SearchBar } from "@/components/ui/page-header";
import { EmptyState } from "@/components/ui/feedback";
import {
  RegistrationChargesTable,
  type RegistrationChargeTableRowData,
} from "@/components/registration/registration-charges-table";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 30;

export default async function RegistrationChargesPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string; status?: string; q?: string }>;
}) {
  // Batch 4W: editing a charge is a class-A normal operation (STAFF + ADMIN);
  // voiding a charge is class B and stays with ADMIN.
  const { profile } = await requireStaff();
  const caps = capabilitiesFor(profile.role);
  const { page, status, q } = await searchParams;
  const pageNum = Math.max(1, Number(page) || 1);
  const statusFilter: RegistrationChargeRow["status"] | undefined =
    status === "ACTIVE" || status === "CANCELLED" ? status : undefined;
  const query = q?.trim() ?? "";

  const opts = { page: pageNum, pageSize: PAGE_SIZE, status: statusFilter };
  const result = query ? await searchRegistrationCharges(query, opts) : await listRegistrationChargesPaged(opts);

  const bmrs = await getBmrsByIds([...new Set(result.rows.map((r) => r.bmr_id))]);
  const bmrMap = new Map<string, BmrRow>(bmrs.map((b) => [b.id, b]));
  const customers = await getCustomersByIds([...new Set(bmrs.map((b) => b.customer_id))]);
  const customerMap = new Map(customers.map((c) => [c.id, c]));

  // Derive all display values on the server from the authoritative
  // ledger-maintained columns; the client table only renders them.
  const tableRows: RegistrationChargeTableRowData[] = result.rows.map((r) => {
    const bmr = bmrMap.get(r.bmr_id);
    return {
      id: r.id,
      chargeType: r.charge_type,
      chargeTypeLabel: registrationChargeTypeLabel(r.charge_type),
      description: r.description,
      status: r.status,
      amount: r.amount,
      paidAmount: r.paid_amount,
      outstanding: registrationChargeOutstanding(r),
      dueDate: r.due_date,
      paymentState: registrationChargePaymentState(r),
      bmrId: r.bmr_id,
      bmrNumber: bmr?.bmr_number ?? null,
      customerName: bmr ? (customerMap.get(bmr.customer_id)?.full_name ?? null) : null,
      createdAt: r.created_at,
    };
  });

  const withParams = (statusValue: string) =>
    `/financial/registration-charges?q=${encodeURIComponent(query)}&status=${statusValue}`;

  const emptyState =
    query && result.rows.length === 0 ? (
      <EmptyState
        title="No matching registration charges"
        description={`No registration charges found for “${query}”. Try a BMR number or customer name.`}
        action={
          <Link
            href={statusFilter ? `/financial/registration-charges?status=${statusFilter}` : "/financial/registration-charges"}
            className="text-[13px] font-medium text-accent hover:underline"
          >
            Clear search
          </Link>
        }
      />
    ) : null;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Registration Charges"
        subtitle={`${result.total} charge${result.total === 1 ? "" : "s"}`}
      />

      <div className="flex flex-wrap items-center gap-2">
        <SearchBar defaultValue={query} placeholder="BMR number or customer…" hiddenFields={{ status: statusFilter }} />
        <div className="flex gap-1 rounded-md border border-edge p-0.5">
          {[
            { label: "All", value: "" },
            { label: "Active", value: "ACTIVE" },
            { label: "Voided", value: "CANCELLED" },
          ].map((f) => (
            <Link
              key={f.value}
              href={withParams(f.value)}
              className={
                "inline-flex min-h-7 items-center rounded px-3 py-1 text-xs font-medium filter-chip " +
                ((statusFilter ?? "") === f.value ? "bg-accent text-accent-foreground" : "text-muted hover:bg-surface-muted hover:text-foreground")
              }
            >
              {f.label}
            </Link>
          ))}
        </div>
      </div>

      {emptyState ?? (
        <RegistrationChargesTable
          rows={tableRows}
          canEdit={caps.normalOperations}
          isAdmin={caps.destructiveOperations}
          pagination={{ page: pageNum, pageSize: PAGE_SIZE, total: result.total, basePath: withParams(statusFilter ?? "") }}
        />
      )}
    </div>
  );
}