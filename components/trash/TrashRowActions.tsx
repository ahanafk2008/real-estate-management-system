"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { trashRestoreAction, trashPurgeAction } from "@/app/actions/trash";
import type { DeletedRecordRow } from "@/lib/repositories/trash.repository";
import type { ActionResult } from "@/lib/server/errors";
import { Button } from "@/components/ui/button";
import { ConfirmDialog, CenteredDialog } from "@/components/ui/dialog";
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

const MOBILE_MENU_WIDTH = 176; // w-44 — matches the previous absolute menu width
const MOBILE_MENU_GAP = 4; // trigger → menu spacing (previous mt-1)
const MOBILE_MENU_GUTTER = 8; // smallest safe margin kept from the viewport edge
const MOBILE_MENU_EST_HEIGHT = 134; // 3 rows × 44px min-height + 1px border × 2

/** Viewport-anchored geometry for the portalled mobile menu. */
type MobileMenuCoords = {
  left: number;
  width: number;
  /** Trigger edge the menu is attached to (its top edge when placed below). */
  top: number;
  placement: "top" | "bottom";
  maxHeight: number;
};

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
  const [menuCoords, setMenuCoords] = useState<MobileMenuCoords | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const mobileMenuRef = useRef<HTMLDivElement>(null);

  /* The mobile menu is portalled to <body> and anchored to the viewport (same
     pattern as TrashFilters): the Trash card container uses overflow-hidden
     for its rounded boundary, which would otherwise clip an
     absolutely-positioned menu on the last card. The menu flips above the
     trigger when there is not enough room below and is clamped inside the
     viewport horizontally. */
  const measureMobileMenu = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const height = mobileMenuRef.current?.offsetHeight ?? MOBILE_MENU_EST_HEIGHT;
    const width = Math.min(MOBILE_MENU_WIDTH, window.innerWidth - MOBILE_MENU_GUTTER * 2);
    const below = window.innerHeight - rect.bottom - MOBILE_MENU_GAP - MOBILE_MENU_GUTTER;
    const above = rect.top - MOBILE_MENU_GAP - MOBILE_MENU_GUTTER;
    const placement = below < height && above > below ? "top" : "bottom";
    const available = placement === "top" ? above : below;
    const maxLeft = window.innerWidth - width - MOBILE_MENU_GUTTER;
    setMenuCoords({
      left: Math.min(Math.max(rect.right - width, MOBILE_MENU_GUTTER), Math.max(maxLeft, MOBILE_MENU_GUTTER)),
      width,
      top: placement === "top" ? rect.top - MOBILE_MENU_GAP : rect.bottom + MOBILE_MENU_GAP,
      placement,
      maxHeight: Math.max(Math.min(height, available), 44),
    });
  }, []);

  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      /* The menu lives in a portal, so it is not inside menuRef. */
      if (menuRef.current?.contains(target)) return;
      if (mobileMenuRef.current?.contains(target)) return;
      setMenuOpen(false);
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

  /* Re-measure with the real menu height once mounted, then keep the
     portalled menu glued to its trigger on scroll/resize. A trigger scrolled
     clear of the viewport dismisses the menu rather than anchoring it
     off-screen. */
  useEffect(() => {
    if (!menuOpen) return;
    measureMobileMenu();
    function reposition(event?: Event) {
      const target = event?.target;
      if (target instanceof Node && mobileMenuRef.current?.contains(target)) return;
      const rect = triggerRef.current?.getBoundingClientRect();
      if (rect && (rect.bottom < 0 || rect.top > window.innerHeight)) {
        setMenuOpen(false);
        return;
      }
      measureMobileMenu();
    }
    document.addEventListener("scroll", reposition, true);
    window.addEventListener("resize", reposition);
    return () => {
      document.removeEventListener("scroll", reposition, true);
      window.removeEventListener("resize", reposition);
    };
  }, [menuOpen, measureMobileMenu]);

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
      {/* Inline action cluster. It is the visible action surface both in the
          ≥lg desktop table row AND in the mobile card between sm and lg (the
          kebab below is `sm:hidden`), so it clears the Meridian 44px bar up to
          lg and keeps the existing 32px desktop density at lg+ (live probe:
          1280 table row 73px high with h-8 actions — parity preserved). */}
      <div className="hidden items-center gap-1 sm:flex">
        <Button size="sm" variant="ghost" className="min-h-11 lg:min-h-0" onClick={() => setDetailsOpen(true)}>
          View details
        </Button>
        <Button size="sm" variant="secondary" className="min-h-11 lg:min-h-0" onClick={() => setRestoreOpen(true)}>
          Restore
        </Button>
        <Button size="sm" variant="danger" className="min-h-11 lg:min-h-0" onClick={() => setPurgeOpen(true)}>
          Permanently delete
        </Button>
      </div>

      {/* Mobile kebab */}
      <div className="relative sm:hidden" ref={menuRef}>
        <button
          ref={triggerRef}
          type="button"
          onClick={() => {
            if (menuOpen) {
              setMenuOpen(false);
              return;
            }
            measureMobileMenu();
            setMenuOpen(true);
          }}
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
      </div>
      {menuOpen && menuCoords
        ? createPortal(
            <div
              ref={mobileMenuRef}
              role="menu"
              className="fixed z-[60] overflow-y-auto overscroll-contain rounded-md border border-edge bg-surface shadow-lg ring-1 ring-black/5 sm:hidden"
              style={{
                left: menuCoords.left,
                width: menuCoords.width,
                maxHeight: menuCoords.maxHeight,
                transformOrigin: menuCoords.placement === "top" ? "bottom right" : "top right",
                ...(menuCoords.placement === "top"
                  ? { bottom: window.innerHeight - menuCoords.top }
                  : { top: menuCoords.top }),
              }}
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
            </div>,
            document.body
          )
        : null}

      {/* View Details (read-only) */}
      <CenteredDialog
        open={detailsOpen}
        onClose={() => setDetailsOpen(false)}
        title="Deleted record"
        footer={
          <Button size="sm" variant="secondary" className="min-h-11 sm:min-h-0" onClick={() => setDetailsOpen(false)}>
            Close
          </Button>
        }
        maxWidth="max-w-2xl"
      >
        {/* Every value slot is a flex child, so it needs BOTH `min-w-0` (a
            flex item's automatic minimum size is its min-content width — the
            whole 80-char token — which overflowed the panel by 348-494px in
            the live probe) and a break opportunity (`break-words`; `break-all`
            on the identifier/UUID slots). */}
        <dl className="space-y-2 text-sm">
          <div className="flex items-start justify-between gap-3">
            <dt className="shrink-0 text-muted">Entity type</dt>
            <dd className="min-w-0 break-words">{label}</dd>
          </div>
          <div className="flex items-start justify-between gap-3">
            <dt className="shrink-0 text-muted">Record</dt>
            <dd className="min-w-0 font-medium text-foreground break-all">{identifier}</dd>
          </div>
          <div className="flex items-start justify-between gap-3">
            <dt className="shrink-0 text-muted">Entity ID</dt>
            <dd className="min-w-0 font-mono text-xs text-foreground break-all">{record.entity_id}</dd>
          </div>
          <div className="flex items-start justify-between gap-3">
            <dt className="shrink-0 text-muted">Deleted at</dt>
            <dd className="min-w-0 break-words">{formatDateTime(record.deleted_at)}</dd>
          </div>
          <div className="flex items-start justify-between gap-3">
            <dt className="shrink-0 text-muted">Deleted by</dt>
            <dd className="min-w-0 break-words">{actorName}</dd>
          </div>
          <div className="flex items-start justify-between gap-3">
            <dt className="shrink-0 text-muted">Purges after</dt>
            <dd className="min-w-0 break-words">{formatDateTime(record.purge_after)}</dd>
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
                  <dt className="shrink-0 text-muted">{titleCase(key)}</dt>
                  <dd className="min-w-0 font-mono text-xs text-foreground break-words text-right">
                    {formatPayloadValue(key, val)}
                  </dd>
                </div>
              ))
            ) : (
              <p className="text-sm text-muted">No recorded data for this record.</p>
            )}
          </dl>
        </div>
      </CenteredDialog>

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
