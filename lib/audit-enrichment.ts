import type { AuditLogRow } from "@/lib/repositories/audit.repository";
import type { BmrRow, BmrPropertyRow } from "@/lib/repositories/bmr.repository";
import type { PropertyRow } from "@/lib/repositories/property.repository";
import type { ProjectRow } from "@/lib/repositories/project.repository";
import type { CustomerRow } from "@/lib/repositories/customer.repository";
import type { PaymentRow } from "@/lib/repositories/payment.repository";
import type { RefundRow } from "@/lib/repositories/refund.repository";
import type { DevChargeRow } from "@/lib/repositories/devCharge.repository";
import type { InstallmentRow } from "@/lib/repositories/installment.repository";
import { getBmrsByIds, getBmrPropertiesByIds } from "@/lib/repositories/bmr.repository";
import { getPropertiesByIds } from "@/lib/repositories/property.repository";
import { getProjectsByIds } from "@/lib/repositories/project.repository";
import { getCustomersByIds } from "@/lib/repositories/customer.repository";
import { getPayment } from "@/lib/repositories/payment.repository";
import { getRefund } from "@/lib/repositories/refund.repository";
import { getDevChargesByIds } from "@/lib/repositories/devCharge.repository";
import { getInstallmentsByIds } from "@/lib/repositories/installment.repository";

export interface EnrichedAuditLog {
  bmr?: {
    id: string;
    bmrNumber: number;
    customerName: string | null;
    projectName: string | null;
  };
  property?: {
    id: string;
    plotNumber: string;
    projectName: string | null;
  };
  project?: {
    id: string;
    name: string;
  };
  customer?: {
    id: string;
    fullName: string;
  };
  payment?: {
    id: string;
    amount: number;
    method: string;
    paymentDate: string;
    receiptNumber: string | null;
  };
  refund?: {
    id: string;
    amount: number;
    method: string;
    refundDate: string;
    status: string;
  };
  developmentCharge?: {
    id: string;
    label: string | null;
    amountDue: number;
    bmrNumber: number | null;
  };
  installment?: {
    id: string;
    installmentNo: number;
    amount: number;
    paidAmount: number;
    status: string;
    bmrNumber: number | null;
  };
  ownershipTransfer?: {
    fromCustomerName: string | null;
    toCustomerName: string | null;
    transferDate: string;
  };
}

export interface AuditEnrichmentResult {
  enrichment: Map<string, EnrichedAuditLog>;
  entityMaps: {
    bmrs: Map<string, BmrRow>;
    bmrProperties: Map<string, BmrPropertyRow>;
    properties: Map<string, PropertyRow>;
    projects: Map<string, ProjectRow>;
    customers: Map<string, CustomerRow>;
  };
}

function extractIdsFromValues(values: unknown): string[] {
  if (!values || typeof values !== "object") return [];
  const obj = values as Record<string, unknown>;
  const ids: string[] = [];
  const idKeys = [
    "bmr_id",
    "property_id",
    "customer_id",
    "owner_customer_id",
    "project_id",
    "payment_id",
    "refund_id",
    "dev_charge_id",
    "installment_id",
    "ownership_id",
  ];
  for (const key of idKeys) {
    const val = obj[key];
    if (typeof val === "string" && val) ids.push(val);
  }
  return ids;
}

function collectAllIds(rows: AuditLogRow[]): {
  entityIds: Set<string>;
  bmrIds: Set<string>;
  bmrPropertyIds: Set<string>;
  propertyIds: Set<string>;
  projectIds: Set<string>;
  customerIds: Set<string>;
  paymentIds: Set<string>;
  refundIds: Set<string>;
  devChargeIds: Set<string>;
  installmentIds: Set<string>;
} {
  const entityIds = new Set<string>();
  const bmrIds = new Set<string>();
  const bmrPropertyIds = new Set<string>();
  const propertyIds = new Set<string>();
  const projectIds = new Set<string>();
  const customerIds = new Set<string>();
  const paymentIds = new Set<string>();
  const refundIds = new Set<string>();
  const devChargeIds = new Set<string>();
  const installmentIds = new Set<string>();

  for (const row of rows) {
    if (row.entity_id) entityIds.add(row.entity_id);

    const oldIds = extractIdsFromValues(row.old_values);
    const newIds = extractIdsFromValues(row.new_values);
    const allExtractedIds = [...oldIds, ...newIds];

    for (const id of allExtractedIds) {
      bmrIds.add(id);
      bmrPropertyIds.add(id);
      propertyIds.add(id);
      projectIds.add(id);
      customerIds.add(id);
      paymentIds.add(id);
      refundIds.add(id);
      devChargeIds.add(id);
      installmentIds.add(id);
    }

    if (row.entity_type === "bmr_accounts" && row.entity_id) {
      bmrIds.add(row.entity_id);
    }
    if (row.entity_type === "bmr_properties" && row.entity_id) {
      bmrPropertyIds.add(row.entity_id);
    }
    if (row.entity_type === "properties" && row.entity_id) {
      propertyIds.add(row.entity_id);
    }
    if (row.entity_type === "projects" && row.entity_id) {
      projectIds.add(row.entity_id);
    }
    if (row.entity_type === "customers" && row.entity_id) {
      customerIds.add(row.entity_id);
    }
    if (row.entity_type === "payments" && row.entity_id) {
      paymentIds.add(row.entity_id);
    }
    if (row.entity_type === "refunds" && row.entity_id) {
      refundIds.add(row.entity_id);
    }
    if (row.entity_type === "development_charges" && row.entity_id) {
      devChargeIds.add(row.entity_id);
    }
    if (row.entity_type === "installments" && row.entity_id) {
      installmentIds.add(row.entity_id);
    }
  }

  return {
    entityIds,
    bmrIds,
    bmrPropertyIds,
    propertyIds,
    projectIds,
    customerIds,
    paymentIds,
    refundIds,
    devChargeIds,
    installmentIds,
  };
}

async function fetchBmrs(ids: string[]): Promise<Map<string, BmrRow>> {
  const bmrs = await getBmrsByIds(ids);
  return new Map(bmrs.map((b) => [b.id, b]));
}

async function fetchBmrProperties(ids: string[]): Promise<Map<string, BmrPropertyRow>> {
  const bmrProperties = await getBmrPropertiesByIds(ids);
  return new Map(bmrProperties.map((bp) => [bp.id, bp]));
}

async function fetchProperties(ids: string[]): Promise<Map<string, PropertyRow>> {
  const properties = await getPropertiesByIds(ids);
  return new Map(properties.map((p) => [p.id, p]));
}

async function fetchProjects(ids: string[]): Promise<Map<string, ProjectRow>> {
  const projects = await getProjectsByIds(ids);
  return new Map(projects.map((p) => [p.id, p]));
}

async function fetchCustomers(ids: string[]): Promise<Map<string, CustomerRow>> {
  const customers = await getCustomersByIds(ids);
  return new Map(customers.map((c) => [c.id, c]));
}

async function fetchPayments(ids: string[]): Promise<Map<string, PaymentRow>> {
  const payments = await Promise.all(ids.map((id) => getPayment(id)));
  const map = new Map<string, PaymentRow>();
  for (const p of payments) {
    if (p) map.set(p.id, p);
  }
  return map;
}

async function fetchRefunds(ids: string[]): Promise<Map<string, RefundRow>> {
  const refunds = await Promise.all(ids.map((id) => getRefund(id)));
  const map = new Map<string, RefundRow>();
  for (const r of refunds) {
    if (r) map.set(r.id, r);
  }
  return map;
}

async function fetchDevCharges(ids: string[]): Promise<Map<string, DevChargeRow>> {
  const devCharges = await getDevChargesByIds(ids);
  return new Map(devCharges.map((d) => [d.id, d]));
}

async function fetchInstallments(ids: string[]): Promise<Map<string, InstallmentRow>> {
  const installments = await getInstallmentsByIds(ids);
  return new Map(installments.map((i) => [i.id, i]));
}

function buildBmrEnrichment(
  bmr: BmrRow | undefined,
  customerMap: Map<string, CustomerRow>,
  projectMap: Map<string, ProjectRow>
): EnrichedAuditLog["bmr"] {
  if (!bmr) return undefined;
  return {
    id: bmr.id,
    bmrNumber: bmr.bmr_number,
    customerName: bmr.customer_id ? customerMap.get(bmr.customer_id)?.full_name ?? null : null,
    projectName: bmr.project_id ? projectMap.get(bmr.project_id)?.name ?? null : null,
  };
}

function buildPropertyEnrichment(
  property: PropertyRow | undefined,
  projectMap: Map<string, ProjectRow>
): EnrichedAuditLog["property"] {
  if (!property) return undefined;
  return {
    id: property.id,
    plotNumber: property.plot_number,
    projectName: property.project_id ? projectMap.get(property.project_id)?.name ?? null : null,
  };
}

function buildProjectEnrichment(project: ProjectRow | undefined): EnrichedAuditLog["project"] {
  if (!project) return undefined;
  return { id: project.id, name: project.name };
}

function buildCustomerEnrichment(customer: CustomerRow | undefined): EnrichedAuditLog["customer"] {
  if (!customer) return undefined;
  return { id: customer.id, fullName: customer.full_name };
}

function buildPaymentEnrichment(payment: PaymentRow | undefined): EnrichedAuditLog["payment"] {
  if (!payment) return undefined;
  return {
    id: payment.id,
    amount: payment.amount,
    method: payment.method,
    paymentDate: payment.payment_date,
    receiptNumber: payment.receipt_number,
  };
}

function buildRefundEnrichment(refund: RefundRow | undefined): EnrichedAuditLog["refund"] {
  if (!refund) return undefined;
  return {
    id: refund.id,
    amount: refund.amount,
    method: refund.method,
    refundDate: refund.refund_date,
    status: refund.status,
  };
}

function buildDevChargeEnrichment(
  devCharge: DevChargeRow | undefined,
  bmrMap: Map<string, BmrRow>
): EnrichedAuditLog["developmentCharge"] {
  if (!devCharge) return undefined;
  const bmr = devCharge.bmr_id ? bmrMap.get(devCharge.bmr_id) : undefined;
  return {
    id: devCharge.id,
    label: devCharge.label,
    amountDue: devCharge.amount_due,
    bmrNumber: bmr?.bmr_number ?? null,
  };
}

function buildInstallmentEnrichment(
  installment: InstallmentRow | undefined,
  bmrMap: Map<string, BmrRow>
): EnrichedAuditLog["installment"] {
  if (!installment) return undefined;
  const bmr = installment.bmr_id ? bmrMap.get(installment.bmr_id) : undefined;
  return {
    id: installment.id,
    installmentNo: installment.installment_no,
    amount: installment.amount,
    paidAmount: installment.paid_amount,
    status: installment.status,
    bmrNumber: bmr?.bmr_number ?? null,
  };
}

function buildOwnershipTransferEnrichment(
  row: AuditLogRow,
  customerMap: Map<string, CustomerRow>
): EnrichedAuditLog["ownershipTransfer"] {
  const oldValues = row.old_values as Record<string, unknown> | null;
  const newValues = row.new_values as Record<string, unknown> | null;

  const fromCustomerId = (oldValues?.owner_customer_id ?? newValues?.owner_customer_id) as string | undefined;
  const toCustomerId = (newValues?.owner_customer_id ?? oldValues?.owner_customer_id) as string | undefined;
  const transferDate = (newValues?.valid_from ?? oldValues?.valid_from ?? row.created_at) as string;

  return {
    fromCustomerName: fromCustomerId ? customerMap.get(fromCustomerId)?.full_name ?? null : null,
    toCustomerName: toCustomerId ? customerMap.get(toCustomerId)?.full_name ?? null : null,
    transferDate,
  };
}

export async function enrichAuditLogs(rows: AuditLogRow[]): Promise<AuditEnrichmentResult> {
  const {
    bmrIds,
    bmrPropertyIds,
    propertyIds,
    projectIds,
    customerIds,
    paymentIds,
    refundIds,
    devChargeIds,
    installmentIds,
  } = collectAllIds(rows);

  const [bmrMap, bmrPropertyMap, propertyMap, projectMap, customerMap, paymentMap, refundMap, devChargeMap, installmentMap] =
    await Promise.all([
      fetchBmrs([...bmrIds]),
      fetchBmrProperties([...bmrPropertyIds]),
      fetchProperties([...propertyIds]),
      fetchProjects([...projectIds]),
      fetchCustomers([...customerIds]),
      fetchPayments([...paymentIds]),
      fetchRefunds([...refundIds]),
      fetchDevCharges([...devChargeIds]),
      fetchInstallments([...installmentIds]),
    ]);

  const enrichment = new Map<string, EnrichedAuditLog>();

  for (const row of rows) {
    const enriched: EnrichedAuditLog = {};

    switch (row.entity_type) {
      case "bmr_accounts": {
        const bmr = bmrMap.get(row.entity_id);
        enriched.bmr = buildBmrEnrichment(bmr, customerMap, projectMap);
        break;
      }
      case "bmr_properties": {
        const bmrProperty = bmrPropertyMap.get(row.entity_id);
        const property = bmrProperty ? propertyMap.get(bmrProperty.property_id) : undefined;
        enriched.property = buildPropertyEnrichment(property, projectMap);
        if (bmrProperty?.bmr_id) {
          const bmr = bmrMap.get(bmrProperty.bmr_id);
          enriched.bmr = buildBmrEnrichment(bmr, customerMap, projectMap);
        }
        break;
      }
      case "properties": {
        const property = propertyMap.get(row.entity_id);
        enriched.property = buildPropertyEnrichment(property, projectMap);
        break;
      }
      case "projects": {
        const project = projectMap.get(row.entity_id);
        enriched.project = buildProjectEnrichment(project);
        break;
      }
      case "customers": {
        const customer = customerMap.get(row.entity_id);
        enriched.customer = buildCustomerEnrichment(customer);
        break;
      }
      case "payments": {
        const payment = paymentMap.get(row.entity_id);
        enriched.payment = buildPaymentEnrichment(payment);
        if (payment?.bmr_id) {
          const bmr = bmrMap.get(payment.bmr_id);
          enriched.bmr = buildBmrEnrichment(bmr, customerMap, projectMap);
        }
        break;
      }
      case "refunds": {
        const refund = refundMap.get(row.entity_id);
        enriched.refund = buildRefundEnrichment(refund);
        if (refund?.bmr_id) {
          const bmr = bmrMap.get(refund.bmr_id);
          enriched.bmr = buildBmrEnrichment(bmr, customerMap, projectMap);
        }
        break;
      }
      case "development_charges": {
        const devCharge = devChargeMap.get(row.entity_id);
        enriched.developmentCharge = buildDevChargeEnrichment(devCharge, bmrMap);
        if (devCharge?.bmr_id) {
          const bmr = bmrMap.get(devCharge.bmr_id);
          enriched.bmr = buildBmrEnrichment(bmr, customerMap, projectMap);
        }
        break;
      }
      case "installments": {
        const installment = installmentMap.get(row.entity_id);
        enriched.installment = buildInstallmentEnrichment(installment, bmrMap);
        if (installment?.bmr_id) {
          const bmr = bmrMap.get(installment.bmr_id);
          enriched.bmr = buildBmrEnrichment(bmr, customerMap, projectMap);
        }
        break;
      }
      case "ownership_history": {
        enriched.ownershipTransfer = buildOwnershipTransferEnrichment(row, customerMap);
        if (row.entity_id) {
          const bmr = bmrMap.get(row.entity_id);
          enriched.bmr = buildBmrEnrichment(bmr, customerMap, projectMap);
        }
        break;
      }
    }

    enrichment.set(row.id, enriched);
  }

  return {
    enrichment,
    entityMaps: {
      bmrs: bmrMap,
      bmrProperties: bmrPropertyMap,
      properties: propertyMap,
      projects: projectMap,
      customers: customerMap,
    },
  };
}

export function getEnrichmentForRow(
  result: AuditEnrichmentResult,
  rowId: string
): EnrichedAuditLog | undefined {
  return result.enrichment.get(rowId);
}