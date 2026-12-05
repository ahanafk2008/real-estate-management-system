"use client";

import { useState, useEffect, useCallback } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { getRemovalDependenciesAction, removeEntityAction } from "@/app/actions/removal";
import type {
  DependencyItem,
  DependencyResolverItem,
  RemovalDependencies,
} from "@/lib/repositories/dependency.repository";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { ActionError } from "@/components/ui/input";
import { LoadingState } from "@/components/ui/feedback";
import { cn } from "@/utils/format";
import { Trash } from "@phosphor-icons/react";
import type { ReactNode } from "react";

interface RemoveButtonProps {
  entityType: "customers" | "projects" | "properties" | "customer_documents" | "bmr_documents";
  entityId: string;
  name?: string;
  label?: string;
  icon?: ReactNode;
  ariaLabel?: string;
  title?: string;
  body?: string;
  maxWidth?: string;
  buttonVariant?: "primary" | "secondary" | "ghost" | "icon" | "danger";
  buttonClassName?: string;
}

export function RemoveButton({
  entityType,
  entityId,
  name,
  label = "Remove",
  icon,
  ariaLabel,
  title,
  body,
  maxWidth,
  buttonVariant = "danger",
  buttonClassName,
}: RemoveButtonProps) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loadingDeps, setLoadingDeps] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dependencies, setDependencies] = useState<RemovalDependencies | null>(null);
  const [confirmationStep, setConfirmationStep] = useState<"review" | "confirm">("review");
  const [confirmed, setConfirmed] = useState(false);

  const defaultTitles: Record<string, string> = {
    customers: "Remove this customer?",
    projects: "Remove this project?",
    properties: "Remove this property?",
    customer_documents: "Remove this document?",
    bmr_documents: "Remove this document?",
  };

  const defaultBodies: Record<string, string> = {
    customers: "The customer will be removed from active lists and marked as removed. All historical records (BMRs, payments, documents, ownership history) will remain intact and can be restored within 90 days if needed.",
    projects: "The project will be removed from active project selection and marked as removed. All properties, BMRs, payments, and historical data will remain intact and can be restored within 90 days if needed.",
    properties: "Only available properties with no BMR history can be removed. The property will be removed from active lists and marked as removed. All historical data will remain intact and can be restored within 90 days if needed.",
    customer_documents: "The document will be removed from current document lists and marked as removed. The stored file and version history remain intact and can be restored within 90 days if needed.",
    bmr_documents: "The document will be removed from current document lists and marked as removed. The stored file and version history remain intact and can be restored within 90 days if needed.",
  };

  const loadDependencies = useCallback(async () => {
    // Set loading state before the async operation
    // This is fine because we're in an async callback, not directly in the effect
    setLoadingDeps(true);
    try {
      const result = await getRemovalDependenciesAction({ entityType, entityId });
      if (result.ok && result.data?.dependencies) {
        setDependencies(result.data.dependencies);
      }
    } catch {
      // Ignore dependency fetch errors
    } finally {
      setLoadingDeps(false);
    }
  }, [entityType, entityId]);

  useEffect(() => {
    let mounted = true;

    if (open) {
      const timeoutId = setTimeout(() => {
        if (mounted) {
          loadDependencies();
        }
      }, 0);
      return () => {
        mounted = false;
        clearTimeout(timeoutId);
      };
    }

    return () => {
      if (!open) {
        setDependencies(null);
        setConfirmationStep("review");
        setConfirmed(false);
      }
    };
  }, [open, loadDependencies]);

  async function handleConfirm() {
    if (confirmationStep === "review") {
      if (dependencies?.blockers.some((b) => b.count > 0)) {
        return;
      }
      if (dependencies?.cascadeRemove.some((c) => c.count > 0)) {
        setConfirmationStep("confirm");
        return;
      }
      await executeRemoval();
    } else if (confirmationStep === "confirm") {
      if (!confirmed) {
        setConfirmed(true);
        return;
      }
      await executeRemoval();
    }
  }

  async function executeRemoval() {
    setBusy(true);
    setError(null);
    const result = await removeEntityAction({ entityType, entityId });
    if (!result.ok) {
      setBusy(false);
      setError(result.error.message);
      return;
    }
    setOpen(false);
    setBusy(false);
    router.refresh();
  }

  const handleOpen = () => {
    setError(null);
    setConfirmationStep("review");
    setConfirmed(false);
    setOpen(true);
  };

  const handleClose = () => {
    setOpen(false);
    setError(null);
    setConfirmationStep("review");
    setConfirmed(false);
  };

  const hasBlockers = dependencies?.blockers.some((b) => b.count > 0) ?? false;
  const hasCascadeRemove = dependencies?.cascadeRemove.some((c) => c.count > 0) ?? false;

  const displayTitle = title ?? defaultTitles[entityType];
  const displayBody = body ?? defaultBodies[entityType];

  return (
    <>
      <Button
        size="sm"
        variant={buttonVariant}
        className={buttonClassName}
        onClick={handleOpen}
        disabled={busy || loadingDeps}
        aria-label={ariaLabel}
      >
        {icon ?? label}
      </Button>
      <ConfirmDialog
        open={open}
        onClose={handleClose}
        onConfirm={handleConfirm}
        title={displayTitle}
        confirmLabel={confirmationStep === "review" ? (hasCascadeRemove ? "Continue" : label) : label}
        cancelLabel={confirmationStep === "review" ? "Cancel" : "Back"}
        danger
        busy={busy || loadingDeps}
        confirmDisabled={
          hasBlockers ||
          (confirmationStep === "confirm" && !confirmed)
        }
        maxWidth={maxWidth}
      >
        {name ? (
          <p className="font-medium text-foreground">
            <span className="text-muted">You are about to remove </span>
            <span className="break-words">{name}</span>
            <span className="text-muted">.</span>
          </p>
        ) : null}
        <p className="text-sm text-muted">{displayBody}</p>

        {loadingDeps ? (
          <LoadingState label="Loading dependencies…" />
        ) : dependencies ? (
          <>
            {dependencies.blockers.length > 0 && (
              <div className="space-y-2 mt-2">
                <p className="text-xs font-medium text-danger">⚠ Blocking Dependencies (Removal Not Allowed)</p>
                <div className="space-y-2">
                  {dependencies.blockers.map((dep, idx) => (
                    <BlockerResolver key={`${dep.entityType}-${idx}`} dep={dep} onClose={handleClose} />
                  ))}
                </div>
                <p className="text-xs text-danger">
                  {dependencies.blockers.map((b) => b.description).join(" ")}
                </p>
                <p className="text-xs text-muted">
                  Resolve the listed items, then re-open this dialog. Dependencies are re-checked each time this dialog opens.
                </p>
              </div>
            )}

            {dependencies.cascadeRemove.length > 0 && (
              <div className="space-y-2 mt-2">
                <p className="text-xs font-medium text-warning">
                  {confirmationStep === "review" ? "Will Also Be Removed" : "Confirm: These Will Be Removed"}
                </p>
                <div className="space-y-1">
                  {dependencies.cascadeRemove.map((dep, idx) => (
                    <div
                      key={`${dep.entityType}-${idx}`}
                      className={cn(
                        "flex items-start justify-between text-sm p-2 rounded",
                        confirmationStep === "confirm" ? "bg-warning-soft border border-warning/30" : "bg-surface-muted"
                      )}
                    >
                      <div>
                        <span className={confirmationStep === "confirm" ? "font-medium text-warning" : "text-foreground"}>
                          {dep.entityLabel}
                        </span>
                        <span className="font-mono tabular-nums text-muted ml-2">({dep.count})</span>
                      </div>
                      {dep.details?.identifiers && dep.details.identifiers.length > 0 && (
                        <span className="text-xs text-muted ml-2 max-w-xs truncate">
                          {dep.details.identifiers.slice(0, 3).join(", ")}
                          {dep.details.identifiers.length > 3 && ` +${dep.details.identifiers.length - 3} more`}
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {dependencies.preserved.length > 0 && (
              <div className="space-y-2 mt-2">
                <p className="text-xs font-medium text-muted">Will Be Preserved (Not Affected)</p>
                <div className="space-y-1 max-h-40 overflow-y-auto">
                  {dependencies.preserved.map((dep, idx) => (
                    <div
                      key={`${dep.entityType}-${idx}`}
                      className="flex items-center justify-between text-sm p-2 rounded bg-surface-muted"
                    >
                      <div>
                        <span className="text-foreground">{dep.entityLabel}</span>
                        {dep.count > 0 && <span className="font-mono tabular-nums text-muted ml-2">({dep.count})</span>}
                      </div>
                      <span className="text-xs text-success ml-2">Preserved</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {confirmationStep === "confirm" && hasCascadeRemove && (
              <div className="mt-3 p-3 rounded bg-warning-soft border border-warning/30">
                <p className="text-xs font-medium text-warning">⚠ Final Confirmation Required</p>
                <p className="text-xs text-warning mt-1">
                  This action will remove <strong>{dependencies.totalAffectedCount} dependent record{dependencies.totalAffectedCount !== 1 ? "s" : ""}</strong> in addition to the main entity.
                  This cannot be undone without restoring from the trash (90-day window).
                </p>
                <label className="flex items-center gap-2 mt-2">
                  <input
                    type="checkbox"
                    checked={confirmed}
                    onChange={(e) => setConfirmed(e.target.checked)}
                    className="rounded border-edge"
                  />
                  <span className="text-sm text-foreground">I understand and confirm this removal</span>
                </label>
              </div>
            )}

            {!hasBlockers && !hasCascadeRemove && dependencies.canRemove && (
              <p className="text-xs text-success mt-2">
                No dependencies found. This entity can be safely removed.
              </p>
            )}
          </>
        ) : null}

        <ActionError error={error} />
      </ConfirmDialog>
    </>
  );
}

export function CustomerRemoveButton({ customerId, name }: { customerId: string; name?: string }) {
  return (
    <RemoveButton
      entityType="customers"
      entityId={customerId}
      name={name}
      icon={<Trash weight="regular" className="h-[18px] w-[18px] text-brick" />}
      ariaLabel="Remove customer"
      buttonVariant="icon"
      buttonClassName="hover:bg-transparent hover:text-brick border-none p-1.5 min-h-11 min-w-11 lg:min-h-0 lg:min-w-0"
      title="Remove this customer?"
      body="The customer will be removed from active lists and marked as removed. All historical records (BMRs, payments, documents, ownership history) will remain intact and can be restored within 90 days if needed."
    />
  );
}

export function ProjectRemoveButton({ projectId, name }: { projectId: string; name?: string }) {
  return (
    <RemoveButton
      entityType="projects"
      entityId={projectId}
      name={name}
      // Mobile D4: the Meridian 44px bar below sm; sm:min-h-0 restores the
      // exact desktop 32px density (PropertyRemoveButton pattern). The shared
      // RemoveButton primitive itself is untouched.
      buttonClassName="min-h-11 sm:min-h-0"
      title="Remove this project?"
      body="The project will be removed from active project selection and marked as removed. All properties, BMRs, payments, and historical data will remain intact and can be restored within 90 days if needed."
    />
  );
}

export function PropertyRemoveButton({ propertyId }: { propertyId: string }) {
  return (
    <RemoveButton
      entityType="properties"
      entityId={propertyId}
      buttonClassName="min-h-11 sm:min-h-0"
      title="Remove this property?"
      body="Only available properties with no BMR history can be removed. The property will be removed from active lists and marked as removed. All historical data will remain intact and can be restored within 90 days if needed."
    />
  );
}

export function DocumentRemoveButton({ kind, documentId }: { kind: "customer" | "bmr"; documentId: string }) {
  return (
    <RemoveButton
      entityType={kind === "customer" ? "customer_documents" : "bmr_documents"}
      entityId={documentId}
      title="Remove this document?"
      body="The document will be removed from current document lists and marked as removed. The stored file and version history remain intact and can be restored within 90 days if needed."
    />
  );
}

interface BlockerResolverProps {
  dep: DependencyItem;
  onClose: () => void;
}

function BlockerResolver({ dep, onClose }: BlockerResolverProps) {
  const resolvers: DependencyResolverItem[] = dep.details?.resolvers ?? [];
  const headerLabel = `${dep.entityLabel} (${dep.count})`;

  return (
    <div className="rounded border border-danger/30 bg-danger-soft p-2 space-y-2">
      <div className="flex items-center justify-between text-sm">
        <span className="font-medium text-danger">{headerLabel}</span>
        <span className="text-xs text-danger">Blocks removal</span>
      </div>
      {resolvers.length > 0 ? (
        <ul className="space-y-2">
          {resolvers.map((r) => (
            <li
              key={`${dep.entityType}-${r.id}`}
              className="rounded border border-edge bg-surface p-2 space-y-2"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  {r.badge ? (
                    <p className="text-sm font-medium text-foreground truncate">{r.badge}</p>
                  ) : null}
                  {r.meta ? (
                    <p className="text-xs text-muted truncate">Project: {r.meta.replace(/^Project:\s*/, "")}</p>
                  ) : null}
                  {r.status ? (
                    <p className="text-xs text-muted">Status: {r.status}</p>
                  ) : null}
                </div>
              </div>
              <div className={cn("flex flex-wrap gap-2")}>
                <Link
                  href={r.primaryHref}
                  onClick={onClose}
                  className={cn(
                    "inline-flex items-center justify-center gap-1.5 h-8 px-3.5 text-[12.8px] rounded-[4px] font-medium leading-none bg-surface text-foreground border border-edge hover:bg-surface-muted btn-transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                  )}
                >
                  {r.primaryLabel}
                </Link>
                {r.secondaryHref && r.secondaryLabel ? (
                  <Link
                    href={r.secondaryHref}
                    onClick={onClose}
                    className={cn(
                      "inline-flex items-center justify-center gap-1.5 h-8 px-3.5 text-[12.8px] rounded-[4px] font-medium leading-none bg-brick text-danger-foreground hover:opacity-90 border border-transparent btn-transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                    )}
                  >
                    {r.secondaryLabel}
                  </Link>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      ) : dep.resolver ? (
        <div className="flex flex-wrap gap-2">
          <Link
            href={dep.resolver.primaryHref}
            onClick={onClose}
            className={cn(
              "inline-flex items-center justify-center gap-1.5 h-8 px-3.5 text-[12.8px] rounded-[4px] font-medium leading-none bg-surface text-foreground border border-edge hover:bg-surface-muted btn-transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            )}
          >
            {dep.resolver.primaryLabel}
          </Link>
          {dep.resolver.secondaryHref && dep.resolver.secondaryLabel ? (
            <Link
              href={dep.resolver.secondaryHref}
              onClick={onClose}
              className={cn(
                "inline-flex items-center justify-center gap-1.5 h-8 px-3.5 text-[12.8px] rounded-[4px] font-medium leading-none bg-brick text-danger-foreground hover:opacity-90 border border-transparent btn-transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              )}
            >
              {dep.resolver.secondaryLabel}
            </Link>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}