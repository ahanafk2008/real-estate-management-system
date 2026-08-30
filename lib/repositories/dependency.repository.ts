import { createClient } from "@/lib/supabase/server";
import { throwOnError } from "./common";

export type DependencyType = "BLOCKING" | "CASCADE_REMOVE" | "PRESERVE" | "REQUIRES_CONFIRMATION";

export interface DependencyResolver {
  primaryLabel: string;
  primaryHref: string;
  secondaryLabel?: string;
  secondaryHref?: string;
}

export interface DependencyResolverItem {
  id: string;
  primaryHref: string;
  primaryLabel: string;
  secondaryLabel?: string;
  secondaryHref?: string;
  meta?: string;
  badge?: string;
  status?: string;
}

export interface DependencyItem {
  entityType: string;
  entityLabel: string;
  count: number;
  type: DependencyType;
  description: string;
  details?: {
    ids: string[];
    identifiers: string[];
    resolvers?: DependencyResolverItem[];
  };
  resolver?: DependencyResolver;
}

export interface RemovalDependencies {
  canRemove: boolean;
  entityType: string;
  entityId: string;
  entityName: string;
  blockers: DependencyItem[];
  cascadeRemove: DependencyItem[];
  preserved: DependencyItem[];
  requiresConfirmation: DependencyItem[];
  totalAffectedCount: number;
  summary: {
    blockerCount: number;
    cascadeCount: number;
    preserveCount: number;
    confirmationCount: number;
  };
}

async function getCustomerDependencies(entityId: string): Promise<RemovalDependencies> {
  const supabase = await createClient();

  const [
    nomineesActive,
    nomineesTotal,
    bmrActive,
    bmrTotal,
    ownershipCurrent,
    ownershipTotal,
    docsCurrent,
    docsTotal,
  ] = await Promise.all([
    supabase.from("nominees").select("id, full_name", { count: "exact" }).eq("customer_id", entityId).is("deleted_at", null),
    supabase.from("nominees").select("id, full_name", { count: "exact" }).eq("customer_id", entityId),
    supabase.from("bmr_accounts").select("id, bmr_number", { count: "exact" }).eq("customer_id", entityId).eq("status", "ACTIVE"),
    supabase.from("bmr_accounts").select("id, bmr_number", { count: "exact" }).eq("customer_id", entityId),
    supabase.from("ownership_history").select("id, bmr_id", { count: "exact" }).eq("owner_customer_id", entityId).is("valid_to", null),
    supabase.from("ownership_history").select("id, bmr_id", { count: "exact" }).eq("owner_customer_id", entityId),
    supabase.from("customer_documents").select("id, original_filename", { count: "exact" }).eq("customer_id", entityId).eq("is_current", true),
    supabase.from("customer_documents").select("id, original_filename", { count: "exact" }).eq("customer_id", entityId),
  ]);

  [nomineesActive, nomineesTotal, bmrActive, bmrTotal, ownershipCurrent, ownershipTotal, docsCurrent, docsTotal].forEach((r) => {
    if (r.error) throwOnError(r.error);
  });

  const { data: customer } = await supabase.from("customers").select("full_name").eq("id", entityId).maybeSingle();

  const blockers: DependencyItem[] = [];
  const cascadeRemove: DependencyItem[] = [];
  const preserved: DependencyItem[] = [];
  const requiresConfirmation: DependencyItem[] = [];

  if ((bmrActive.count ?? 0) > 0) {
    const activeBmrIds = bmrActive.data?.map((b) => b.id) ?? [];
    const projectNamesById = new Map<string, string>();
    const bmrStatusById = new Map<string, string>();
    if (activeBmrIds.length > 0) {
      const { data: bmrMeta } = await supabase
        .from("bmr_accounts")
        .select("id, project_id, status")
        .in("id", activeBmrIds);
      const projectIds = Array.from(
        new Set((bmrMeta ?? []).map((b) => b.project_id).filter(Boolean) as string[])
      );
      const projectNameMap = new Map<string, string>();
      if (projectIds.length > 0) {
        const { data: projectRows } = await supabase
          .from("projects")
          .select("id, name")
          .in("id", projectIds);
        for (const p of projectRows ?? []) {
          projectNameMap.set(p.id, p.name);
        }
      }
      for (const row of bmrMeta ?? []) {
        bmrStatusById.set(row.id, row.status);
        const name = projectNameMap.get(row.project_id);
        if (name) projectNamesById.set(row.id, name);
      }
    }
    const resolvers: DependencyResolverItem[] = (bmrActive.data ?? []).map((b) => {
      const projectName = projectNamesById.get(b.id);
      const status = bmrStatusById.get(b.id) ?? "ACTIVE";
      return {
        id: b.id,
        primaryHref: `/bmrs/${b.id}`,
        primaryLabel: "Open BMR",
        secondaryLabel: "Cancel BMR",
        secondaryHref: `/bmrs/${b.id}/cancel`,
        meta: projectName ? `Project: ${projectName}` : undefined,
        badge: `BMR #${b.bmr_number}`,
        status,
      };
    });
    blockers.push({
      entityType: "bmr_accounts",
      entityLabel: "Active BMR Accounts",
      count: bmrActive.count ?? 0,
      type: "BLOCKING",
      description: "Customer has active BMR accounts. Each BMR must be cancelled or completed before the customer can be removed.",
      details: {
        ids: activeBmrIds,
        identifiers: bmrActive.data?.map((b) => `BMR #${b.bmr_number}`) ?? [],
        resolvers,
      },
      resolver: {
        primaryLabel: "Open BMR",
        primaryHref: activeBmrIds[0] ? `/bmrs/${activeBmrIds[0]}` : "/bmrs",
        secondaryLabel: "Cancel BMR",
        secondaryHref: activeBmrIds[0] ? `/bmrs/${activeBmrIds[0]}/cancel` : "/bmrs",
      },
    });
  }

  if ((ownershipCurrent.count ?? 0) > 0) {
    const ownershipIds = ownershipCurrent.data?.map((o) => o.id) ?? [];
    const ownershipBmrIds = Array.from(
      new Set((ownershipCurrent.data ?? []).map((o) => o.bmr_id).filter(Boolean) as string[])
    );
    const bmrNumberById = new Map<string, number>();
    if (ownershipBmrIds.length > 0) {
      const { data: bmrRows } = await supabase
        .from("bmr_accounts")
        .select("id, bmr_number")
        .in("id", ownershipBmrIds);
      for (const row of bmrRows ?? []) {
        bmrNumberById.set(row.id, row.bmr_number);
      }
    }
    const resolvers: DependencyResolverItem[] = (ownershipCurrent.data ?? []).map((o) => ({
      id: o.id,
      primaryHref: `/ownership/transfers/new?bmr=${o.bmr_id}`,
      primaryLabel: "Resolve Ownership",
      badge: bmrNumberById.has(o.bmr_id)
        ? `BMR #${bmrNumberById.get(o.bmr_id)}`
        : `BMR ${o.bmr_id.slice(0, 8)}`,
    }));
    blockers.push({
      entityType: "ownership_history",
      entityLabel: "Current Ownership Records",
      count: ownershipCurrent.count ?? 0,
      type: "BLOCKING",
      description: "Customer is the current owner of one or more BMRs. Ownership must be transferred first.",
      details: {
        ids: ownershipIds,
        identifiers:
          ownershipCurrent.data?.map((o) => {
            const num = bmrNumberById.get(o.bmr_id);
            return num !== undefined ? `BMR #${num}` : `BMR ${o.bmr_id.slice(0, 8)}`;
          }) ?? [],
        resolvers,
      },
      resolver: {
        primaryLabel: "Resolve Ownership",
        primaryHref: ownershipBmrIds[0]
          ? `/ownership/transfers/new?bmr=${ownershipBmrIds[0]}`
          : "/ownership/transfers/new",
      },
    });
  }

  if ((nomineesActive.count ?? 0) > 0) {
    cascadeRemove.push({
      entityType: "nominees",
      entityLabel: "Active Nominees",
      count: nomineesActive.count ?? 0,
      type: "CASCADE_REMOVE",
      description: "Active nominees will be soft-deleted (archived) together with the customer.",
      details: { ids: nomineesActive.data?.map((n) => n.id) ?? [], identifiers: nomineesActive.data?.map((n) => n.full_name) ?? [] },
    });
  }

  if ((docsCurrent.count ?? 0) > 0) {
    cascadeRemove.push({
      entityType: "customer_documents",
      entityLabel: "Current Customer Documents",
      count: docsCurrent.count ?? 0,
      type: "CASCADE_REMOVE",
      description: "Current documents will be soft-deleted (archived) together with the customer. Version history in storage is preserved.",
      details: { ids: docsCurrent.data?.map((d) => d.id) ?? [], identifiers: docsCurrent.data?.map((d) => d.original_filename) ?? [] },
    });
  }

  if ((bmrTotal.count ?? 0) > (bmrActive.count ?? 0)) {
    const cancelledCount = (bmrTotal.count ?? 0) - (bmrActive.count ?? 0);
    preserved.push({
      entityType: "bmr_accounts",
      entityLabel: "Cancelled BMR Accounts",
      count: cancelledCount,
      type: "PRESERVE",
      description: "Cancelled BMRs are preserved as financial history. They are not affected by customer removal.",
    });
  }

  if ((ownershipTotal.count ?? 0) > (ownershipCurrent.count ?? 0)) {
    const historicalCount = (ownershipTotal.count ?? 0) - (ownershipCurrent.count ?? 0);
    preserved.push({
      entityType: "ownership_history",
      entityLabel: "Historical Ownership Records",
      count: historicalCount,
      type: "PRESERVE",
      description: "Previous ownership records are preserved as financial history.",
    });
  }

  if ((docsTotal.count ?? 0) > (docsCurrent.count ?? 0)) {
    const historicalCount = (docsTotal.count ?? 0) - (docsCurrent.count ?? 0);
    preserved.push({
      entityType: "customer_documents",
      entityLabel: "Historical Document Versions",
      count: historicalCount,
      type: "PRESERVE",
      description: "Previous document versions are preserved in storage and metadata.",
    });
  }

  if ((nomineesTotal.count ?? 0) > (nomineesActive.count ?? 0)) {
    const historicalCount = (nomineesTotal.count ?? 0) - (nomineesActive.count ?? 0);
    preserved.push({
      entityType: "nominees",
      entityLabel: "Historical Nominees",
      count: historicalCount,
      type: "PRESERVE",
      description: "Previously archived nominees are preserved.",
    });
  }

  preserved.push({
    entityType: "payments",
    entityLabel: "Payment Records",
    count: 0,
    type: "PRESERVE",
    description: "All payment records (including cancelled/bounced) are preserved as immutable financial history.",
  });

  preserved.push({
    entityType: "refunds",
    entityLabel: "Refund Records",
    count: 0,
    type: "PRESERVE",
    description: "All refund records are preserved as immutable financial history.",
  });

  preserved.push({
    entityType: "audit_logs",
    entityLabel: "Audit Logs",
    count: 0,
    type: "PRESERVE",
    description: "Complete audit trail for this customer is preserved.",
  });

  const blockerCount = blockers.reduce((sum, b) => sum + b.count, 0);
  const cascadeCount = cascadeRemove.reduce((sum, c) => sum + c.count, 0);
  const preserveCount = preserved.reduce((sum, p) => sum + p.count, 0);
  const confirmationCount = requiresConfirmation.reduce((sum, c) => sum + c.count, 0);

  return {
    canRemove: blockerCount === 0,
    entityType: "customers",
    entityId,
    entityName: customer?.full_name ?? "Unknown",
    blockers,
    cascadeRemove,
    preserved,
    requiresConfirmation,
    totalAffectedCount: cascadeCount,
    summary: {
      blockerCount,
      cascadeCount,
      preserveCount,
      confirmationCount,
    },
  };
}

async function getProjectDependencies(entityId: string): Promise<RemovalDependencies> {
  const supabase = await createClient();

  const [
    propsAvailable,
    propsBooked,
    propsSold,
    propsTotal,
    bmrActive,
    bmrTotal,
  ] = await Promise.all([
    supabase.from("properties").select("id, plot_number", { count: "exact" }).eq("project_id", entityId).eq("status", "AVAILABLE").is("deleted_at", null),
    supabase.from("properties").select("id, plot_number", { count: "exact" }).eq("project_id", entityId).eq("status", "BOOKED").is("deleted_at", null),
    supabase.from("properties").select("id, plot_number", { count: "exact" }).eq("project_id", entityId).eq("status", "SOLD").is("deleted_at", null),
    supabase.from("properties").select("id, plot_number", { count: "exact" }).eq("project_id", entityId).is("deleted_at", null),
    supabase.from("bmr_accounts").select("id, bmr_number", { count: "exact" }).eq("project_id", entityId).eq("status", "ACTIVE"),
    supabase.from("bmr_accounts").select("id, bmr_number", { count: "exact" }).eq("project_id", entityId),
  ]);

  [propsAvailable, propsBooked, propsSold, propsTotal, bmrActive, bmrTotal].forEach((r) => {
    if (r.error) throwOnError(r.error);
  });

  const { data: project } = await supabase.from("projects").select("name").eq("id", entityId).maybeSingle();

  const blockers: DependencyItem[] = [];
  const cascadeRemove: DependencyItem[] = [];
  const preserved: DependencyItem[] = [];
  const requiresConfirmation: DependencyItem[] = [];

  if ((bmrActive.count ?? 0) > 0) {
    blockers.push({
      entityType: "bmr_accounts",
      entityLabel: "Active BMR Accounts",
      count: bmrActive.count ?? 0,
      type: "BLOCKING",
      description: "Project has active BMR accounts. All BMRs must be cancelled or completed before the project can be removed.",
      details: { ids: bmrActive.data?.map((b) => b.id) ?? [], identifiers: bmrActive.data?.map((b) => `BMR #${b.bmr_number}`) ?? [] },
    });
  }

  if ((propsBooked.count ?? 0) > 0) {
    blockers.push({
      entityType: "properties",
      entityLabel: "Booked Properties",
      count: propsBooked.count ?? 0,
      type: "BLOCKING",
      description: "Project has booked properties linked to BMRs. These BMRs must be cancelled first.",
      details: { ids: propsBooked.data?.map((p) => p.id) ?? [], identifiers: propsBooked.data?.map((p) => `Plot ${p.plot_number}`) ?? [] },
    });
  }

  if ((propsSold.count ?? 0) > 0) {
    blockers.push({
      entityType: "properties",
      entityLabel: "Sold Properties",
      count: propsSold.count ?? 0,
      type: "BLOCKING",
      description: "Project has sold properties with completed BMRs. These are permanent records.",
      details: { ids: propsSold.data?.map((p) => p.id) ?? [], identifiers: propsSold.data?.map((p) => `Plot ${p.plot_number}`) ?? [] },
    });
  }

  if ((propsAvailable.count ?? 0) > 0) {
    cascadeRemove.push({
      entityType: "properties",
      entityLabel: "Available Properties",
      count: propsAvailable.count ?? 0,
      type: "CASCADE_REMOVE",
      description: "Available properties will be soft-deleted (archived) together with the project.",
      details: { ids: propsAvailable.data?.map((p) => p.id) ?? [], identifiers: propsAvailable.data?.map((p) => `Plot ${p.plot_number}`) ?? [] },
    });
  }

  if ((bmrTotal.count ?? 0) > (bmrActive.count ?? 0)) {
    const cancelledCount = (bmrTotal.count ?? 0) - (bmrActive.count ?? 0);
    preserved.push({
      entityType: "bmr_accounts",
      entityLabel: "Cancelled BMR Accounts",
      count: cancelledCount,
      type: "PRESERVE",
      description: "Cancelled BMRs are preserved as financial history.",
    });
  }

  preserved.push({
    entityType: "properties",
    entityLabel: "Booked/Sold Properties",
    count: (propsBooked.count ?? 0) + (propsSold.count ?? 0),
    type: "PRESERVE",
    description: "Properties with BMR history are preserved. Their BMR links and financial history remain intact.",
  });

  preserved.push({
    entityType: "installments",
    entityLabel: "Installment Records",
    count: 0,
    type: "PRESERVE",
    description: "All installment records (active/cancelled) are preserved as financial history.",
  });

  preserved.push({
    entityType: "development_charges",
    entityLabel: "Development Charge Records",
    count: 0,
    type: "PRESERVE",
    description: "All development charge records are preserved as financial history.",
  });

  preserved.push({
    entityType: "payments",
    entityLabel: "Payment Records",
    count: 0,
    type: "PRESERVE",
    description: "All payment records are preserved as immutable financial history.",
  });

  preserved.push({
    entityType: "refunds",
    entityLabel: "Refund Records",
    count: 0,
    type: "PRESERVE",
    description: "All refund records are preserved as immutable financial history.",
  });

  preserved.push({
    entityType: "ownership_history",
    entityLabel: "Ownership History",
    count: 0,
    type: "PRESERVE",
    description: "Complete ownership history for all BMRs in this project is preserved.",
  });

  preserved.push({
    entityType: "land_registrations",
    entityLabel: "Land Registrations",
    count: 0,
    type: "PRESERVE",
    description: "Legal land registration records are permanent and never deleted.",
  });

  preserved.push({
    entityType: "audit_logs",
    entityLabel: "Audit Logs",
    count: 0,
    type: "PRESERVE",
    description: "Complete audit trail for this project is preserved.",
  });

  const blockerCount = blockers.reduce((sum, b) => sum + b.count, 0);
  const cascadeCount = cascadeRemove.reduce((sum, c) => sum + c.count, 0);
  const preserveCount = preserved.reduce((sum, p) => sum + p.count, 0);
  const confirmationCount = requiresConfirmation.reduce((sum, c) => sum + c.count, 0);

  return {
    canRemove: blockerCount === 0,
    entityType: "projects",
    entityId,
    entityName: project?.name ?? "Unknown",
    blockers,
    cascadeRemove,
    preserved,
    requiresConfirmation,
    totalAffectedCount: cascadeCount,
    summary: {
      blockerCount,
      cascadeCount,
      preserveCount,
      confirmationCount,
    },
  };
}

async function getPropertyDependencies(entityId: string): Promise<RemovalDependencies> {
  const supabase = await createClient();

  const [
    bmrLinksActive,
    bmrLinksTotal,
    propertyResult,
  ] = await Promise.all([
    supabase.from("bmr_properties").select("id, bmr_id, status", { count: "exact" }).eq("property_id", entityId).eq("status", "ACTIVE"),
    supabase.from("bmr_properties").select("id, bmr_id, status", { count: "exact" }).eq("property_id", entityId),
    supabase.from("properties").select("plot_number, status").eq("id", entityId).maybeSingle(),
  ]);

  [bmrLinksActive, bmrLinksTotal, propertyResult].forEach((r) => {
    if (r.error) throwOnError(r.error);
  });

  const property = propertyResult.data;
  const blockers: DependencyItem[] = [];
  const cascadeRemove: DependencyItem[] = [];
  const preserved: DependencyItem[] = [];
  const requiresConfirmation: DependencyItem[] = [];

  if ((bmrLinksActive.count ?? 0) > 0) {
    blockers.push({
      entityType: "bmr_properties",
      entityLabel: "Active BMR Links",
      count: bmrLinksActive.count ?? 0,
      type: "BLOCKING",
      description: "Property is linked to active BMR(s). The BMR must be cancelled first.",
      details: { ids: bmrLinksActive.data?.map((l) => l.id) ?? [], identifiers: bmrLinksActive.data?.map((l) => `BMR ${l.bmr_id}`) ?? [] },
    });
  }

  const historicalLinks = (bmrLinksTotal.count ?? 0) - (bmrLinksActive.count ?? 0);
  if (historicalLinks > 0) {
    preserved.push({
      entityType: "bmr_properties",
      entityLabel: "Historical BMR Links",
      count: historicalLinks,
      type: "PRESERVE",
      description: "Previous BMR links (cancelled/completed) are preserved as history.",
    });
  }

  if (property?.status === "AVAILABLE" && (bmrLinksTotal.count ?? 0) === 0) {
    cascadeRemove.push({
      entityType: "properties",
      entityLabel: "This Property",
      count: 1,
      type: "CASCADE_REMOVE",
      description: "This available property with no BMR history will be soft-deleted (archived).",
      details: { ids: [entityId], identifiers: [`Plot ${property.plot_number}`] },
    });
  } else if (property?.status !== "AVAILABLE") {
    blockers.push({
      entityType: "properties",
      entityLabel: "Property Status",
      count: 1,
      type: "BLOCKING",
      description: `Property is ${property?.status.toLowerCase()}. Only AVAILABLE properties with no BMR history can be removed.`,
    });
  }

  preserved.push({
    entityType: "audit_logs",
    entityLabel: "Audit Logs",
    count: 0,
    type: "PRESERVE",
    description: "Complete audit trail for this property is preserved.",
  });

  const blockerCount = blockers.reduce((sum, b) => sum + b.count, 0);
  const cascadeCount = cascadeRemove.reduce((sum, c) => sum + c.count, 0);
  const preserveCount = preserved.reduce((sum, p) => sum + p.count, 0);
  const confirmationCount = requiresConfirmation.reduce((sum, c) => sum + c.count, 0);

  return {
    canRemove: blockerCount === 0,
    entityType: "properties",
    entityId,
    entityName: property ? `Plot ${property.plot_number}` : "Unknown",
    blockers,
    cascadeRemove,
    preserved,
    requiresConfirmation,
    totalAffectedCount: cascadeCount,
    summary: {
      blockerCount,
      cascadeCount,
      preserveCount,
      confirmationCount,
    },
  };
}

async function getDocumentDependencies(entityId: string, kind: "customer" | "bmr"): Promise<RemovalDependencies> {
  const supabase = await createClient();

  const table = kind === "customer" ? "customer_documents" : "bmr_documents";

  const { data: doc } = await supabase
    .from(table)
    .select("original_filename, version, is_current")
    .eq("id", entityId)
    .maybeSingle();

  if (!doc) {
    return {
      canRemove: false,
      entityType: table,
      entityId,
      entityName: "Unknown",
      blockers: [{
        entityType: table,
        entityLabel: "Document",
        count: 1,
        type: "BLOCKING",
        description: "Document not found.",
      }],
      cascadeRemove: [],
      preserved: [],
      requiresConfirmation: [],
      totalAffectedCount: 0,
      summary: { blockerCount: 1, cascadeCount: 0, preserveCount: 0, confirmationCount: 0 },
    };
  }

  const blockers: DependencyItem[] = [];
  const cascadeRemove: DependencyItem[] = [];
  const preserved: DependencyItem[] = [];
  const requiresConfirmation: DependencyItem[] = [];

  cascadeRemove.push({
    entityType: table,
    entityLabel: `${kind === "customer" ? "Customer" : "BMR"} Document`,
    count: 1,
    type: "CASCADE_REMOVE",
    description: `Document "${doc.original_filename}" (v${doc.version}) will be soft-deleted. The file in storage and version history are preserved.`,
    details: { ids: [entityId], identifiers: [`${doc.original_filename} (v${doc.version})`] },
  });

  if (!doc.is_current) {
    preserved.push({
      entityType: table,
      entityLabel: "Historical Document Versions",
      count: doc.version - 1,
      type: "PRESERVE",
      description: "Previous versions of this document are preserved in storage and metadata.",
    });
  }

  preserved.push({
    entityType: "storage",
    entityLabel: "Storage File",
    count: 1,
    type: "PRESERVE",
    description: "The actual file in Supabase Storage is never deleted; only the database metadata is archived.",
  });

  const blockerCount = blockers.reduce((sum, b) => sum + b.count, 0);
  const cascadeCount = cascadeRemove.reduce((sum, c) => sum + c.count, 0);
  const preserveCount = preserved.reduce((sum, p) => sum + p.count, 0);
  const confirmationCount = requiresConfirmation.reduce((sum, c) => sum + c.count, 0);

  return {
    canRemove: blockerCount === 0,
    entityType: table,
    entityId,
    entityName: doc.original_filename,
    blockers,
    cascadeRemove,
    preserved,
    requiresConfirmation,
    totalAffectedCount: cascadeCount,
    summary: {
      blockerCount,
      cascadeCount,
      preserveCount,
      confirmationCount,
    },
  };
}

export async function checkRemovalDependencies(
  entityType: "customers" | "projects" | "properties" | "customer_documents" | "bmr_documents",
  entityId: string
): Promise<RemovalDependencies> {
  switch (entityType) {
    case "customers":
      return getCustomerDependencies(entityId);
    case "projects":
      return getProjectDependencies(entityId);
    case "properties":
      return getPropertyDependencies(entityId);
    case "customer_documents":
      return getDocumentDependencies(entityId, "customer");
    case "bmr_documents":
      return getDocumentDependencies(entityId, "bmr");
    default:
      throw new Error(`Unsupported entity type for dependency check: ${entityType}`);
  }
}