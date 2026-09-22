import type { AuditLogRow } from "@/lib/repositories/audit.repository";

const ENTITY_LABEL: Record<string, string> = {
  bmr_accounts: "BMR Account",
  bmr_properties: "Property",
  payments: "Payment",
  payment_allocations: "Payment Allocation",
  refunds: "Refund",
  refund_allocations: "Refund Line",
  ownership_history: "Ownership Transfer",
  development_charges: "Development Charge",
  customers: "Customer",
  customer_documents: "Customer Document",
  bmr_documents: "BMR Document",
  nominees: "Nominee",
  installments: "Installment",
  properties: "Property",
  projects: "Project",
  land_registrations: "Land Registration",
  deleted_records: "Trash",
  audit_logs: "Audit",
  profiles: "Profile",
};

function humanize(value: string): string {
  return value
    .replace(/[_-]+/g, " ")
    .trim()
    .toLowerCase()
    .split(" ")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

function getEntityLabel(entityType: string): string {
  return ENTITY_LABEL[entityType] ?? humanize(entityType);
}

function getActivityLabel(row: AuditLogRow): string {
  const action = row.action?.toUpperCase();
  const entityType = row.entity_type;

  if (action === "CREATE") {
    switch (entityType) {
      case "bmr_accounts":
        return "BMR Created";
      case "bmr_properties":
        return "Plot Linked";
      case "payments":
        return "Payment Received";
      case "refunds":
        return "Payment Refunded";
      case "ownership_history":
        return "Ownership Transferred";
      case "development_charges":
        return "Development Charge Added";
      case "customers":
        return "Customer Added";
      case "customer_documents":
        return "Document Uploaded";
      case "bmr_documents":
        return "BMR Document Uploaded";
      case "payment_allocations":
        return "Allocation Created";
      case "nominees":
        return "Nominee Added";
      case "installments":
        return "Installments Generated";
      case "projects":
        return "Project Created";
      case "properties":
        return "Property Added";
    }
  }

  if (action === "UPDATE" || action === "PAYMENT_EDIT") {
    switch (entityType) {
      case "payments":
        return "Payment Updated";
      case "bmr_accounts":
        return "BMR Updated";
      case "bmr_properties":
        return "Property Link Updated";
      case "customers":
        return "Customer Updated";
      case "development_charges":
        return "Development Charge Updated";
      case "refunds":
        return "Refund Updated";
    }
  }

  if (action === "DELETE" || action === "CANCEL" || action === "REMOVE") {
    switch (entityType) {
      case "payments":
        return "Payment Cancelled";
      case "refunds":
        return "Refund Cancelled";
      case "bmr_accounts":
        return "BMR Cancelled";
      case "bmr_properties":
        return "Plot Link Removed";
      case "customers":
        return "Customer Removed";
      case "customer_documents":
        return "Document Removed";
      case "bmr_documents":
        return "BMR Document Removed";
      case "properties":
        return "Property Removed";
      case "projects":
        return "Project Removed";
      case "nominees":
        return "Nominee Removed";
      case "payment_allocations":
        return "Allocation Reversed";
      case "refund_allocations":
        return "Refund Line Reversed";
    }
  }

  if (action === "BOUNCE") {
    if (entityType === "payments") return "Cheque Bounced";
  }

  if (action === "REVERSE") {
    switch (entityType) {
      case "payment_allocations":
        return "Allocation Reversed";
      case "refund_allocations":
        return "Refund Line Reversed";
    }
  }

  if (action === "TRANSFER") {
    if (entityType === "ownership_history") return "Ownership Transferred";
  }

  if (action === "REFUND") {
    if (entityType === "refunds") return "Payment Refunded";
  }

  if (action === "STATUS_CHANGE") {
    if (entityType === "bmr_accounts") return "BMR Status Changed";
  }

  if (action === "RESTORE") {
    return `${getEntityLabel(entityType)} Restored`;
  }

  if (action === "PURGE") {
    return `${getEntityLabel(entityType)} Purged`;
  }

  if (action === "DATA_EXPORT_CREATED") {
    if (entityType === "data_export") return "Data Export Created";
  }

  if (action === "MFA_ENROLL") {
    return "MFA Enabled";
  }
  if (action === "MFA_DISABLE") {
    return "MFA Disabled";
  }
  if (action === "MFA_CHALLENGE_TOTP") {
    return "MFA Sign-in Verified";
  }
  if (action === "MFA_RECOVERY_CODE_USED") {
    return "MFA Recovery Code Used";
  }
  if (action === "MFA_RECOVERY_CODES_REGENERATED") {
    return "MFA Recovery Codes Regenerated";
  }

  if (action === "ROLE_PROMOTE") {
    if (entityType === "profiles") return "Promoted to ADMIN";
  }

  const actionLabel = action?.charAt(0).toUpperCase() + action?.slice(1).toLowerCase();
  return `${actionLabel} ${getEntityLabel(entityType)}`;
}

function getDescription(row: AuditLogRow): string {
  const summary = row.summary?.trim();
  if (summary) {
    return summary;
  }

  const action = row.action?.toUpperCase();
  const entityType = row.entity_type;
  const entityLabel = getEntityLabel(entityType);

  return `${action?.charAt(0).toUpperCase() + action?.slice(1).toLowerCase()} ${entityLabel}`;
}

export function transformAuditLog(row: AuditLogRow): {
  activity: string;
  description: string;
} {
  return {
    activity: getActivityLabel(row),
    description: getDescription(row),
  };
}

export function getEntityDisplayName(entityType: string): string {
  return getEntityLabel(entityType);
}