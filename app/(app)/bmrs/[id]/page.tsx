import Link from "next/link";
import { notFound } from "next/navigation";
import { requireStaff } from "@/lib/server/auth";
import { getBmr, listBmrProperties } from "@/lib/repositories/bmr.repository";
import { getLedger } from "@/lib/repositories/ledger.repository";
import { getCustomer, getCustomersByIds } from "@/lib/repositories/customer.repository";
import { getProject } from "@/lib/repositories/project.repository";
import { getPropertiesByIds } from "@/lib/repositories/property.repository";
import { getInstallmentSchedule } from "@/lib/repositories/installment.repository";
import { toInstallmentDisplayRows } from "@/lib/installments/display";
import { listPayments, listPaymentIdsWithActiveAllocations } from "@/lib/repositories/payment.repository";
import { listDevelopmentCharges } from "@/lib/repositories/devCharge.repository";
import { listRegistrationCharges } from "@/lib/repositories/registrationCharge.repository";
import {
  registrationChargePaymentState,
  registrationChargeOutstanding,
  registrationChargeTypeLabel,
} from "@/lib/registrations/display";
import { hasPendingSchedule, PENDING_SCHEDULE_LABEL } from "@/lib/bmr/schedule";
import type { RegistrationChargeTableRowData } from "@/components/registration/registration-charges-table";
import { listRefunds, getBmrRefundSummary } from "@/lib/repositories/refund.repository";
import { getOwnershipHistory } from "@/lib/repositories/ownership.repository";
import { listBmrDocuments } from "@/lib/repositories/document.repository";
import { getProfilesByIds } from "@/lib/repositories/profile.repository";
import { getRecordActivity } from "@/lib/repositories/activity.repository";
import { shapeActivity } from "@/lib/activity-loader";
import { ActivityTimeline } from "@/components/activity/activity-timeline";
import { listLandRegistrationsByBmr } from "@/lib/repositories/landRegistration.repository";
import { Icon } from "@/components/layout/icons";
import { BmrHeader } from "@/components/bmr/bmr-header";
import { BmrSectionNav } from "@/components/bmr/section-nav";
import { BmrFinancialRail } from "@/components/bmr/bmr-rail";
import { BmrActions } from "@/components/bmr/actions";
import { GenerateBmrPdfButton } from "@/components/pdf/generate-pdf-button";
import { listBmrsForSelector } from "@/lib/repositories/bmr.repository";
import { formatDate } from "@/utils/format";
import { capabilitiesFor } from "@/lib/permissions";
import {
  OverviewTab,
  PropertiesTab,
  FinancialTab,
  InstallmentsTab,
  PaymentsTab,
  DevChargesTab,
  RegistrationChargesTab,
  RefundsTab,
  RegistrationsTab,
  OwnershipTab,
  DocumentsTab,
} from "@/components/bmr/tabs";

export const dynamic = "force-dynamic";

const TABS = [
  { key: "overview", label: "Overview" },
  { key: "properties", label: "Properties" },
  { key: "financial", label: "Financial" },
  { key: "installments", label: "Installments" },
  { key: "payments", label: "Payments" },
  { key: "dev-charges", label: "Dev Charges" },
  { key: "registration-charges", label: "Registration Charges" },
  { key: "land-registration", label: "Land Registration" },
  { key: "refunds", label: "Refunds" },
  { key: "ownership", label: "Ownership" },
  { key: "documents", label: "Documents" },
  { key: "audit", label: "Activity" },
] as const;

export default async function BmrDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string }>;
}) {
  const { id } = await params;
  const { tab } = await searchParams;
  const session = await requireStaff();
  const caps = capabilitiesFor(session.profile.role);

  const [
    bmr,
    ledger,
    links,
    installments,
    payments,
    devCharges,
    registrationCharges,
    refunds,
    ownership,
    documents,
    refundSummary,
    activityRows,
    selectorBmrs,
    registrations,
  ] = await Promise.all([
    getBmr(id),
    getLedger(id),
    listBmrProperties(id),
    getInstallmentSchedule(id).then(toInstallmentDisplayRows),
    listPayments({ bmrId: id, pageSize: 200 }),
    listDevelopmentCharges(id),
    listRegistrationCharges(id),
    listRefunds({ bmrId: id, pageSize: 200 }),
    getOwnershipHistory(id),
    listBmrDocuments(id),
    getBmrRefundSummary(id),
    getRecordActivity("bmr_accounts", id),
    listBmrsForSelector(20),
    listLandRegistrationsByBmr(id),
  ]);

  if (!bmr || !ledger) notFound();

  const [currentCustomer, project, properties, uploaders] = await Promise.all([
    getCustomer(ledger.customer_id),
    getProject(bmr.project_id),
    getPropertiesByIds(links.map((l) => l.property_id)),
    getProfilesByIds(documents.map((d) => d.uploaded_by)),
  ]);

  // Activity tab: the BMR's timeline (record + payments, refunds, charges,
  // plots, documents, ownership, registrations) with human actor names. The
  // RPC resolves under the caller's RLS, so a session that cannot see the BMR
  // gets an empty timeline (00071).
  const activityEntries = await shapeActivity(activityRows, id);

  const propertyMap = new Map(properties.map((p) => [p.id, p]));
  const uploaderMap = new Map(uploaders.map((u) => [u.id, u]));

  // Registration Charges tab rows: the same server-derived display values the
  // global Registration Charges module renders, scoped to this BMR only.
  const registrationChargeRows: RegistrationChargeTableRowData[] = registrationCharges.map((r) => ({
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
    bmrNumber: bmr.bmr_number,
    customerName: currentCustomer?.full_name ?? null,
    createdAt: r.created_at,
  }));

  // ADMIN-only refund entry point eligibility: payments of this BMR that
  // currently hold ACTIVE allocations (the refund wizard's refundable source).
  // Refunds are locked once the BMR is no longer ACTIVE (DB-enforced, migration
  // 00042), so ACTIVE payments on a COMPLETED/CANCELLED BMR are NOT listed here.
  const refundablePaymentIds = caps.destructiveOperations
    ? await listPaymentIdsWithActiveAllocations(payments.rows.map((p) => p.id))
    : [];
  const refundablePayments = caps.destructiveOperations && bmr.status === "ACTIVE"
    ? payments.rows
        .filter((p) => p.status === "ACTIVE" && refundablePaymentIds.includes(p.id))
        .map((p) => ({
          id: p.id,
          receiptNumber: p.receipt_number,
          amount: p.amount ?? 0,
          paymentDate: p.payment_date,
        }))
    : [];

  const tabKey = TABS.some((t) => t.key === tab) ? (tab as string) : "overview";
  const baseHref = `/bmrs/${id}`;
  const tabs = TABS.map((t) => ({ key: t.key, label: t.label, href: `${baseHref}?tab=${t.key}` }));

  const customerIds = [...new Set(ownership.map((o) => o.owner_customer_id))];
  const ownerCustomers = await getCustomersByIds(customerIds);
  const ownerMap = new Map(ownerCustomers.map((c) => [c.id, c]));

  const currentLink = links.find((l) => l.status === "ACTIVE") ?? links[0] ?? null;
  const currentProperty = currentLink ? propertyMap.get(currentLink.property_id) ?? null : null;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          href="/bmrs"
          className="inline-flex items-center gap-1 text-[12.5px] font-medium text-muted hover:text-foreground"
        >
          <Icon name="arrow" className="h-3.5 w-3.5 rotate-180" />
          BMR Accounts
        </Link>
        <div className="flex flex-wrap items-center gap-2">
          <GenerateBmrPdfButton bmrId={bmr.id} />
          <BmrActions
            bmr={bmr}
            canOperate={caps.normalOperations}
            canDestruct={caps.destructiveOperations}
            refundablePayments={refundablePayments}
          />
        </div>
      </div>

      <BmrHeader
        bmr={bmr}
        ledger={ledger}
        customerName={currentCustomer?.full_name ?? "—"}
        project={project}
        bmrPropertyCount={links.length}
      />

      {selectorBmrs.length > 1 ? (
        <BmrSelector currentId={bmr.id} items={selectorBmrs} />
      ) : null}

      <BmrSectionNav tabs={tabs} active={tabKey} />

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[1fr_300px]">
        <div className="min-w-0 space-y-4">
          <div key={tabKey} className="tab-panel">
            {tabKey === "overview" ? (
              <OverviewTab
                ledger={ledger}
                bmr={bmr}
                links={links}
                propertyMap={propertyMap}
                refundSummary={refundSummary}
                customer={currentCustomer}
                canOperate={caps.normalOperations}
              />
            ) : null}
            {tabKey === "properties" ? (
              <PropertiesTab
                links={links}
                propertyMap={propertyMap}
                bmrId={id}
                bmrStatus={bmr.status}
                ledger={ledger}
                canOperate={caps.normalOperations}
              />
            ) : null}
            {tabKey === "financial" ? (
              <FinancialTab
                ledger={ledger}
                bmr={bmr}
                refundSummary={refundSummary}
                registrationCharges={registrationCharges}
                links={links}
                canOperate={caps.normalOperations}
              />
            ) : null}
            {tabKey === "installments" ? <InstallmentsTab installments={installments} /> : null}
            {tabKey === "payments" ? (
              <PaymentsTab
                payments={payments.rows}
                bmrId={id}
                canOperate={caps.normalOperations}
                isAdmin={caps.destructiveOperations}
                refundablePaymentIds={refundablePaymentIds}
                bmrStatus={bmr.status}
              />
            ) : null}
            {tabKey === "dev-charges" ? <DevChargesTab charges={devCharges} bmrId={id} canOperate={caps.normalOperations} /> : null}
            {tabKey === "registration-charges" ? (
              <RegistrationChargesTab
                charges={registrationChargeRows}
                bmrId={id}
                canEdit={caps.normalOperations}
                isAdmin={caps.destructiveOperations}
              />
            ) : null}
            {tabKey === "refunds" ? (
              <RefundsTab
                refunds={refunds.rows}
                isAdmin={caps.destructiveOperations}
                refundablePayments={refundablePayments}
                bmrActive={bmr.status === "ACTIVE"}
              />
            ) : null}
            {tabKey === "land-registration" ? <RegistrationsTab registrations={registrations} /> : null}
            {tabKey === "ownership" ? <OwnershipTab history={ownership} ownerMap={ownerMap} /> : null}
            {tabKey === "documents" ? (
              <DocumentsTab
                documents={documents}
                uploaderMap={uploaderMap}
                bmrId={id}
                isAdmin={caps.administration}
              />
            ) : null}
            {tabKey === "audit" ? (
              <ActivityTimeline
                entries={activityEntries}
                title="Activity"
                description="Every recorded action on this BMR and its related records"
              />
            ) : null}
          </div>
        </div>

        <div className="lg:sticky lg:top-[78px] lg:self-start">
          <BmrFinancialRail
            ledger={ledger}
            property={currentProperty}
            refundSummary={refundSummary}
            link={currentLink}
            projectName={project?.name}
          />
        </div>
      </div>

      <p className="font-mono text-[10.5px] text-subtle">
        BMR created {formatDate(bmr.generated_at)} ·{" "}
        {hasPendingSchedule(bmr) ? (
          <span className="text-gold">{PENDING_SCHEDULE_LABEL}</span>
        ) : (
          <>
            {bmr.installment_count} installments of{" "}
            <span className="text-muted">৳{bmr.installment_amount!.toLocaleString("en-IN")}</span>
          </>
        )}
      </p>
    </div>
  );
}

function BmrSelector({
  currentId,
  items,
}: {
  currentId: string;
  items: { id: string; bmr_number: string | null; status: string; customer_name: string | null }[];
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="font-mono text-[10.5px] uppercase tracking-[1.3px] text-subtle">
        Jump to
      </span>
      <div className="flex flex-wrap items-center gap-1.5">
        {items.map((b) => {
          const isActive = b.id === currentId;
          return (
            <Link
              key={b.id}
              href={`/bmrs/${b.id}`}
              className={
                "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 font-mono text-[11.5px] transition-colors " +
                (isActive
                  ? "border-accent-strong bg-accent-wash text-foreground"
                  : "border-edge text-muted hover:border-edge-strong hover:text-foreground")
              }
            >
              <span>BMR {b.bmr_number}</span>
              {b.customer_name ? (
                <span className="hidden text-muted sm:inline">· {b.customer_name.split(" ")[0]}</span>
              ) : null}
            </Link>
          );
        })}
      </div>
    </div>
  );
}
