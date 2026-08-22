import Link from "next/link";
import { notFound } from "next/navigation";
import { requireStaff } from "@/lib/server/auth";
import { getBmr, listBmrProperties } from "@/lib/repositories/bmr.repository";
import { getLedger } from "@/lib/repositories/ledger.repository";
import { getCustomer, getCustomersByIds } from "@/lib/repositories/customer.repository";
import { getProject } from "@/lib/repositories/project.repository";
import { getPropertiesByIds } from "@/lib/repositories/property.repository";
import { getInstallmentSchedule } from "@/lib/repositories/installment.repository";
import { listPayments } from "@/lib/repositories/payment.repository";
import { listDevelopmentCharges } from "@/lib/repositories/devCharge.repository";
import { listRefunds, getBmrRefundSummary } from "@/lib/repositories/refund.repository";
import { getOwnershipHistory } from "@/lib/repositories/ownership.repository";
import { listBmrDocuments } from "@/lib/repositories/document.repository";
import { listAuditLogs } from "@/lib/repositories/audit.repository";
import { getProfilesByIds } from "@/lib/repositories/profile.repository";
import { FinancialSummary, Money } from "@/components/ui/money";
import { StatusBadge } from "@/components/ui/badge";
import { Tabs } from "@/components/ui/page-header";
import { formatDate } from "@/utils/format";
import {
  OverviewTab,
  PropertiesTab,
  InstallmentsTab,
  PaymentsTab,
  DevChargesTab,
  RefundsTab,
  OwnershipTab,
  DocumentsTab,
  AuditTab,
} from "@/components/bmr/tabs";
import { BmrActions } from "@/components/bmr/actions";
import { GenerateBmrPdfButton } from "@/components/pdf/generate-pdf-button";

export const dynamic = "force-dynamic";

const TABS = [
  { key: "overview", label: "Overview" },
  { key: "properties", label: "Properties" },
  { key: "installments", label: "Installments" },
  { key: "payments", label: "Payments" },
  { key: "dev-charges", label: "Dev Charges" },
  { key: "refunds", label: "Refunds" },
  { key: "ownership", label: "Ownership" },
  { key: "documents", label: "Documents" },
  { key: "audit", label: "Audit" },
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
  const isAdmin = session.profile.role === "ADMIN";

  const [bmr, ledger, links, installments, payments, devCharges, refunds, ownership, documents, refundSummary, auditResult] =
    await Promise.all([
      getBmr(id),
      getLedger(id),
      listBmrProperties(id),
      getInstallmentSchedule(id),
      listPayments({ bmrId: id, pageSize: 200 }),
      listDevelopmentCharges(id),
      listRefunds({ bmrId: id, pageSize: 200 }),
      getOwnershipHistory(id),
      listBmrDocuments(id),
      getBmrRefundSummary(id),
      isAdmin ? listAuditLogs({ entityType: "bmr_accounts", entityId: id, pageSize: 100 }) : Promise.resolve(null),
    ]);

  if (!bmr || !ledger) notFound();

  const [currentCustomer, project, properties, uploaders] = await Promise.all([
    getCustomer(ledger.customer_id),
    getProject(bmr.project_id),
    getPropertiesByIds(links.map((l) => l.property_id)),
    getProfilesByIds(documents.map((d) => d.uploaded_by)),
  ]);

  const propertyMap = new Map(properties.map((p) => [p.id, p]));
  const uploaderMap = new Map(uploaders.map((u) => [u.id, u]));

  const tabKey = TABS.some((t) => t.key === tab) ? (tab as string) : "overview";
  const baseHref = `/bmrs/${id}`;
  const tabs = TABS.map((t) => ({ key: t.key, label: t.label, href: `${baseHref}?tab=${t.key}` }));

  const customerIds = [...new Set(ownership.map((o) => o.owner_customer_id))];
  const ownerCustomers = await getCustomersByIds(customerIds);
  const ownerMap = new Map(ownerCustomers.map((c) => [c.id, c]));

  return (
    <div className="space-y-5">
      <div>
        <Link href="/bmrs" className="mb-1.5 inline-flex items-center gap-1 text-xs font-medium text-muted hover:text-foreground">
          <svg viewBox="0 0 20 20" fill="currentColor" className="h-3.5 w-3.5" aria-hidden>
            <path fillRule="evenodd" d="M17 10a.75.75 0 01-.75.75H5.612l4.158 3.96a.75.75 0 11-1.04 1.08l-5.5-5.25a.75.75 0 010-1.08l5.5-5.25a.75.75 0 111.04 1.08L5.612 9.25H16.25A.75.75 0 0117 10z" clipRule="evenodd" />
          </svg>
          BMR Accounts
        </Link>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <h1 className="text-2xl font-bold tracking-tight text-foreground">BMR {bmr.bmr_number}</h1>
            <StatusBadge status={bmr.status} />
          </div>
          <GenerateBmrPdfButton bmrId={bmr.id} />
          <BmrActions bmr={bmr} isAdmin={isAdmin} />
        </div>
        <p className="mt-1 text-sm text-muted">
          {currentCustomer?.full_name ?? "—"} · {project?.name ?? "—"}
          {bmr.cancelled_at ? ` · Cancelled ${formatDate(bmr.cancelled_at)}` : ""}
        </p>
      </div>

      <FinancialSummary payable={ledger.total_payable} paid={ledger.total_paid} remaining={ledger.remaining} />

      <Tabs tabs={tabs} active={tabKey} />

      {tabKey === "overview" ? (
        <OverviewTab
          ledger={ledger}
          bmr={bmr}
          links={links}
          propertyMap={propertyMap}
          refundSummary={refundSummary}
        />
      ) : null}
      {tabKey === "properties" ? <PropertiesTab links={links} propertyMap={propertyMap} /> : null}
      {tabKey === "installments" ? <InstallmentsTab installments={installments} /> : null}
      {tabKey === "payments" ? <PaymentsTab payments={payments.rows} bmrId={id} isAdmin={isAdmin} /> : null}
      {tabKey === "dev-charges" ? <DevChargesTab charges={devCharges} bmrId={id} isAdmin={isAdmin} /> : null}
      {tabKey === "refunds" ? <RefundsTab refunds={refunds.rows} /> : null}
      {tabKey === "ownership" ? <OwnershipTab history={ownership} ownerMap={ownerMap} /> : null}
      {tabKey === "documents" ? (
        <DocumentsTab documents={documents} uploaderMap={uploaderMap} bmrId={id} isAdmin={isAdmin} />
      ) : null}
      {tabKey === "audit" && isAdmin && auditResult ? <AuditTab logs={auditResult.rows} /> : null}
      {tabKey === "audit" && !isAdmin ? (
        <p className="text-sm text-muted">Audit logs are visible to administrators only.</p>
      ) : null}

      <p className="text-xs text-subtle">
        BMR created {formatDate(bmr.generated_at)} · {bmr.installment_count} installments of{" "}
        <Money value={bmr.installment_amount} />
      </p>
    </div>
  );
}