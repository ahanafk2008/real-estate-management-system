"use client";

import { useEffect } from "react";
import { cn } from "@/utils/format";
import { Button } from "./button";

function Sheet({ children, onClose, className, maxWidth }: { children: React.ReactNode; onClose: () => void; className?: string; maxWidth?: string }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [onClose]);

  return (
    <div
      className={cn("sheet-overlay fixed inset-0 z-50 flex items-center justify-center bg-overlay p-4", className)}
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      <div
        className={cn("sheet-panel flex max-h-[calc(100vh-2rem)] w-full flex-col overflow-hidden rounded-[10px] border border-edge-soft bg-surface", maxWidth)}
        style={{ boxShadow: "var(--shadow-card)" }}
        onClick={(e) => e.stopPropagation()}
      >
        {children}
      </div>
    </div>
  );
}

export function BottomSheet({
  open,
  onClose,
  title,
  children,
  footer,
  footerClassName,
}: {
  open: boolean;
  onClose: () => void;
  title?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
  footerClassName?: string;
}) {
  if (!open) return null;
  return (
    <Sheet onClose={onClose} className="items-end sm:items-center">
      <div className="flex shrink-0 items-center justify-between border-b border-edge px-4 py-3 w-full max-w-lg">
        <h3 className="text-sm font-semibold text-foreground">{title}</h3>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="-mr-3 inline-flex h-11 w-11 items-center justify-center rounded-md text-muted hover:bg-surface-muted hover:text-foreground focus:outline-2 focus:outline-offset-2 focus:outline-accent sm:-mr-2 sm:h-8 sm:w-8"
        >
          <svg viewBox="0 0 20 20" fill="currentColor" className="h-4 w-4" aria-hidden>
            <path d="M6.28 5.22a.75.75 0 00-1.06 1.06L8.94 10l-3.72 3.72a.75.75 0 101.06 1.06L10 11.06l3.72 3.72a.75.75 0 101.06-1.06L11.06 10l3.72-3.72a.75.75 0 00-1.06-1.06L10 8.94 6.28 5.22z" />
          </svg>
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">{children}</div>
      {footer ? (
        <div
          className={cn(
            "flex shrink-0 flex-wrap justify-end gap-2 border-t border-edge px-4 pt-3 pb-[max(env(safe-area-inset-bottom),0.75rem)]",
            footerClassName
          )}
        >
          {footer}
        </div>
      ) : null}
    </Sheet>
  );
}

export function CenteredDialog({
  open,
  onClose,
  title,
  children,
  footer,
  footerClassName,
  maxWidth = "max-w-2xl",
}: {
  open: boolean;
  onClose: () => void;
  title?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
  footerClassName?: string;
  maxWidth?: string;
}) {
  if (!open) return null;
  return (
    <Sheet onClose={onClose} maxWidth={maxWidth}>
      <div className="flex shrink-0 items-center justify-between border-b border-edge px-4 py-3 w-full">
        <h3 className="text-sm font-semibold text-foreground">{title}</h3>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="-mr-3 inline-flex h-11 w-11 items-center justify-center rounded-md text-muted hover:bg-surface-muted hover:text-foreground focus:outline-2 focus:outline-offset-2 focus:outline-accent sm:-mr-2 sm:h-8 sm:w-8"
        >
          <svg viewBox="0 0 20 20" fill="currentColor" className="h-4 w-4" aria-hidden>
            <path d="M6.28 5.22a.75.75 0 00-1.06 1.06L8.94 10l-3.72 3.72a.75.75 0 101.06 1.06L10 11.06l3.72 3.72a.75.75 0 101.06-1.06L11.06 10l3.72-3.72a.75.75 0 00-1.06-1.06L10 8.94 6.28 5.22z" />
          </svg>
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">{children}</div>
      {footer ? (
        <div
          className={cn(
            "flex shrink-0 flex-wrap justify-end gap-2 border-t border-edge px-4 pt-3 pb-[max(env(safe-area-inset-bottom),0.75rem)]",
            footerClassName
          )}
        >
          {footer}
        </div>
      ) : null}
    </Sheet>
  );
}

export function ConfirmDialog({
  open,
  onClose,
  title,
  children,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  onConfirm,
  danger,
  busy,
  confirmDisabled,
}: {
  open: boolean;
  onClose: () => void;
  title: React.ReactNode;
  children: React.ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  onConfirm: () => void;
  danger?: boolean;
  busy?: boolean;
  confirmDisabled?: boolean;
}) {
  if (!open) return null;
  return (
    <Sheet onClose={onClose}>
      <div className="shrink-0 border-b border-edge px-4 py-3">
        <h3 className={cn("text-sm font-semibold", danger ? "text-danger" : "text-foreground")}>
          {title}
        </h3>
      </div>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-4 text-sm text-muted">
        {children}
      </div>
      <div className="flex shrink-0 justify-end gap-2 border-t border-edge-soft px-4 py-3">
        <Button variant="ghost" onClick={onClose} disabled={busy}>
          {cancelLabel}
        </Button>
        <Button
          variant={danger ? "danger" : "primary"}
          onClick={onConfirm}
          disabled={busy || confirmDisabled}
        >
          {busy ? "Working…" : confirmLabel}
        </Button>
      </div>
    </Sheet>
  );
}

export function ChangeBlock({
  label,
  current,
  next,
}: {
  label: string;
  current?: React.ReactNode;
  next?: React.ReactNode;
}) {
  return (
    <div className="rounded-md border border-edge bg-surface-muted p-3">
      <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">{label}</p>
      {current !== undefined ? (
        <p className="flex items-center justify-between gap-2 text-sm">
          <span className="text-muted">Current</span>
          <span className="font-medium text-foreground">{current}</span>
        </p>
      ) : null}
      {next !== undefined ? (
        <p className="mt-1 flex items-center justify-between gap-2 text-sm">
          <span className="text-muted">After</span>
          <span className={cn("font-medium", next === "—" ? "text-muted" : "text-foreground")}>
            {next}
          </span>
        </p>
      ) : null}
    </div>
  );
}