"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { trashRestoreAction, trashPurgeAction } from "@/app/actions/trash";
import type { DeletedRecordRow } from "@/lib/repositories/trash.repository";
import type { ActionResult } from "@/lib/server/errors";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { BottomSheet } from "@/components/ui/dialog";
import { ActionError } from "@/components/ui/input";
import { formatDateTime, titleCase } from "@/utils/format";

type PayloadObject = Record<string, unknown>;

function isObject(v: unknown): v is PayloadObject {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

function formatPayloadValue(key: string, value: unknown): string {
  if (value === null || value === undefined) return "—";
  if (key.endsWith("_at") && typeof value === "string") {
    const formatted = formatDateTime(value);
    return formatted === "—" ? String(value) : formatted;
  }
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "object") {
    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  }
  return String(value);
}

interface ConfirmProps {
  label: string;
  title: string;
  body: string;
  variant: "primary" | "secondary" | "ghost" | "danger";
  open: boolean;
  onClose: () => void;
  busy: boolean;
  error: string | null;
  onConfirm: () => void;
  warn?: string;
}

function ActionConfirm({ label, title, body, variant, open, onClose, busy, error, onConfirm, warn }: ConfirmProps) {
  return (
    <ConfirmDialog
      open={open}
      onClose={onClose}
      onConfirm={onConfirm}
      title={title}
      confirmLabel={label}
      danger={variant === "danger"}
      busy={busy}
    >
      <p>{body}</p>
      {warn ? <p className="text-danger">{warn}</p> : null}
      <ActionError error={error} />
    </ConfirmDialog>
  );
}

export function TrashRowActions({
  record,
  actorName,
  label,
  identifier,
}: {
  record: DeletedRecordRow;
  actorName: string;
  label: string;
  identifier: string;
}) {
  const router = useRouter();
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [restoreOpen, setRestoreOpen] = useState(false);
  const [purgeOpen, setPurgeOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);

  async function run(action: () => Promise<ActionResult<unknown>>, onOk: () => void) {
    setBusy(true);
    setError(null);
    const result = await action();
    if (!result.ok) {
      setBusy(false);
      setError(result.error.message);
      return;
    }
    setBusy(false);
    onOk();
    router.refresh();
  }

  const handleRestore = () =>
    run(() => trashRestoreAction({ recordId: record.id }), () => setRestoreOpen(false));
  const handlePurge = () =>
    run(() => trashPurgeAction({ recordId: record.id }), () => setPurgeOpen(false));

  return (
    <>
      {/* Desktop inline actions */}
      <div className="hidden items-center gap-1 sm:flex">
        <Button size="sm" variant="ghost" onClick={() => setDetailsOpen(true)}>
          View details
        </Button>
        <Button size="sm" variant="secondary" onClick={() => setRestoreOpen(true)}>
          Restore
        </Button>
        <Button size="sm" variant="danger" onClick={() => setPurgeOpen(true)}>
          Permanently delete
        </Button>
      </div>

      {/* Mobile kebab */}
      <div className="relative sm:hidden" ref={menuRef}>
        <button
          type="button"
          onClick={() => setMenuOpen(!menuOpen)}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          className="inline-flex h-11 w-11 items-center justify-center rounded-md text-muted hover:bg-surface-muted hover:text-foreground focus:outline-2 focus:outline-offset-2 focus:outline-accent"
          aria-label="Actions"
        >
          <svg viewBox="0 0 20 20" fill="currentColor" className="h-5 w-5" aria-hidden>
            <circle cx="5" cy="12" r="1.75" />
            <circle cx="10" cy="12" r="1.75" />
            <circle cx="15" cy="12" r="1.75" />
          </svg>
        </button>
        {menuOpen && (
          <div
            role="menu"
            className="absolute top-full right-0 z-50 mt-1 w-44 rounded-md border border-edge bg-surface shadow-lg ring-1 ring-black/5"
          >
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setMenuOpen(false);
                setDetailsOpen(true);
              }}
              className="block w-full min-h-[44px] px-3 py-2 text-left text-sm text-foreground hover:bg-surface-muted"
            >
              View details
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setMenuOpen(false);
                setRestoreOpen(true);
              }}
              className="block w-full min-h-[44px] px-3 py-2 text-left text-sm text-foreground hover:bg-surface-muted"
            >
              Restore
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setMenuOpen(false);
                setPurgeOpen(true);
              }}
              className="block w-full min-h-[44px] px-3 py-2 text-left text-sm text-danger hover:bg-surface-muted"
            >
              Permanently delete
            </button>
          </div>
        )}
      </div>

      {/* View Details (read-only) */}
      <BottomSheet
        open={detailsOpen}
        onClose={() => setDetailsOpen(false)}
        title="Deleted record"
        footer={
          <Button size="sm" variant="secondary" onClick={() => setDetailsOpen(false)}>
            Close
          </Button>
        }
      >
        <dl className="space-y-2 text-sm">
          <div className="flex items-start justify-between gap-3">
            <dt className="text-muted">Entity type</dt>
            <dd>{label}</dd>
          </div>
          <div className="flex items-start justify-between gap-3">
            <dt className="text-muted">Record</dt>
            <dd className="font-medium text-foreground break-all">{identifier}</dd>
          </div>
          <div className="flex items-start justify-between gap-3">
            <dt className="text-muted">Entity ID</dt>
            <dd className="font-mono text-xs text-foreground break-all">{record.entity_id}</dd>
          </div>
          <div className="flex items-start justify-between gap-3">
            <dt className="text-muted">Deleted at</dt>
            <dd>{formatDateTime(record.deleted_at)}</dd>
          </div>
          <div className="flex items-start justify-between gap-3">
            <dt className="text-muted">Deleted by</dt>
            <dd>{actorName}</dd>
          </div>
          <div className="flex items-start justify-between gap-3">
            <dt className="text-muted">Purges after</dt>
            <dd>{formatDateTime(record.purge_after)}</dd>
          </div>
        </dl>

        <div className="mt-4 border-t border-edge pt-3">
          <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">
            Restored record data
          </p>
          <dl className="space-y-1.5 text-sm">
            {isObject(record.restore_payload) ? (
              Object.entries(record.restore_payload as PayloadObject).map(([key, val]) => (
                <div key={key} className="flex items-start justify-between gap-3">
                  <dt className="text-muted">{titleCase(key)}</dt>
                  <dd className="font-mono text-xs text-foreground break-words text-right">
                    {formatPayloadValue(key, val)}
                  </dd>
                </div>
              ))
            ) : (
              <p className="text-sm text-muted">No recorded data for this record.</p>
            )}
          </dl>
        </div>
      </BottomSheet>

      {/* Restore confirm */}
      <ActionConfirm
        label="Restore"
        title="Restore this record?"
        body={`This will return the ${label.toLowerCase()} to its previous state. The record will leave the Trash.`}
        variant="secondary"
        open={restoreOpen}
        onClose={() => {
          setRestoreOpen(false);
          setError(null);
        }}
        busy={busy}
        error={error}
        onConfirm={handleRestore}
      />

      {/* Permanently delete confirm */}
      <ActionConfirm
        label="Permanently delete"
        title="Permanently delete this record?"
        body={`This removes the ${label.toLowerCase()} from the system. Records that are still referenced by other data (for example a customer with BMRs) cannot be permanently deleted.`}
        variant="danger"
        open={purgeOpen}
        onClose={() => {
          setPurgeOpen(false);
          setError(null);
        }}
        busy={busy}
        error={error}
        onConfirm={handlePurge}
        warn="This action cannot be undone."
      />
    </>
  );
}
