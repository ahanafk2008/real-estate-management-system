"use client";

import { useEffect, useId, useRef, useState } from "react";
import { cn } from "@/utils/format";
import { Button } from "./button";
import { Icon } from "@/components/layout/icons";

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function Sheet({
  children,
  open,
  onClose,
  className,
  maxWidth,
  ariaLabelledBy,
}: {
  children: React.ReactNode;
  open: boolean;
  onClose: () => void;
  className?: string;
  maxWidth?: string;
  ariaLabelledBy?: string;
}) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  });

  // Run focus / escape / body-lock while the dialog is logically open.
  // The cleanup runs when `open` flips false so focus is restored before
  // the exit animation begins, while the overlay remains mounted for the
  // exit transition managed by data-state below.
  useEffect(() => {
    if (!open) return;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    const rafId = window.requestAnimationFrame(() => {
      const first = panelRef.current?.querySelector<HTMLElement>(FOCUSABLE_SELECTOR);
      first?.focus({ preventScroll: true });
    });

    // Dependency-free focus trap: keep Tab / Shift+Tab cycling inside the
    // panel so keyboard users cannot tab into the background document while a
    // modal dialog is open. Vanilla listeners keep this working for every
    // dialog variant (Sheet / BottomSheet / CenteredDialog / ConfirmDialog)
    // without a new dependency.
    const isVisible = (el: HTMLElement) =>
      !el.hasAttribute("disabled") &&
      el.getAttribute("aria-hidden") !== "true" &&
      el.offsetParent !== null;
    const focusables = () =>
      [...(panelRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR) ?? [])].filter(isVisible);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onCloseRef.current();
        return;
      }
      if (e.key !== "Tab") return;
      const items = focusables();
      if (items.length === 0) {
        // Nothing to cycle through — hold focus on the panel itself.
        e.preventDefault();
        panelRef.current?.focus({ preventScroll: true });
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement as HTMLElement | null;
      if (e.shiftKey && (active === first || !panelRef.current?.contains(active))) {
        e.preventDefault();
        last.focus({ preventScroll: true });
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus({ preventScroll: true });
      }
    };
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      window.cancelAnimationFrame(rafId);
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
      if (previouslyFocused && document.contains(previouslyFocused)) {
        previouslyFocused.focus({ preventScroll: true });
      }
    };
  }, [open]);

  return (
    <div
      className={cn("sheet-overlay fixed inset-0 z-50 flex items-center justify-center bg-overlay p-4", className)}
      onClick={open ? onClose : undefined}
      role="dialog"
      aria-modal="true"
      aria-labelledby={ariaLabelledBy}
      data-state={open ? "open" : "closed"}
      inert={!open}
    >
      <div
        ref={panelRef}
        className={cn("sheet-panel flex max-h-[calc(100vh-2rem)] w-full flex-col overflow-hidden rounded-[10px] border border-edge-soft bg-surface", maxWidth)}
        style={{ boxShadow: "var(--shadow-card)" }}
        onClick={(e) => e.stopPropagation()}
        data-state={open ? "open" : "closed"}
      >
        {children}
      </div>
    </div>
  );
}

function useDeferredUnmount(open: boolean, durationMs: number) {
  const [mounted, setMounted] = useState(open);
  const closing = useRef(false);
  useEffect(() => {
    if (open && !mounted) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setMounted(true);
      return;
    }
    if (open) {
      closing.current = false;
      return;
    }
    if (!mounted || closing.current) return;
    closing.current = true;
    const id = window.setTimeout(() => {
      closing.current = false;
      setMounted(false);
    }, durationMs);
    return () => window.clearTimeout(id);
  }, [open, durationMs, mounted]);
  return mounted;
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
  const titleId = `sheet-title-${useId()}`;
  const mounted = useDeferredUnmount(open, 180);
  if (!mounted) return null;
  return (
    <Sheet open={open} onClose={onClose} className="items-end sm:items-center" ariaLabelledBy={title ? titleId : undefined}>
      <div className="flex shrink-0 items-center justify-between border-b border-edge px-4 py-3 w-full max-w-lg">
        <h3 id={title ? titleId : undefined} className="font-serif text-[15.5px] leading-tight text-foreground">{title}</h3>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="-mr-3 inline-flex h-11 w-11 items-center justify-center rounded-md text-muted hover:bg-surface-muted hover:text-foreground focus:outline-2 focus:outline-offset-2 focus:outline-accent sm:-mr-2 sm:h-8 sm:w-8"
        >
          <Icon name="close" className="h-4 w-4" />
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
  const titleId = `sheet-title-${useId()}`;
  const mounted = useDeferredUnmount(open, 180);
  if (!mounted) return null;
  return (
    <Sheet open={open} onClose={onClose} maxWidth={maxWidth} ariaLabelledBy={title ? titleId : undefined}>
      <div className="flex shrink-0 items-center justify-between border-b border-edge px-4 py-3 w-full">
        <h3 id={title ? titleId : undefined} className="font-serif text-[15.5px] leading-tight text-foreground">{title}</h3>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="-mr-3 inline-flex h-11 w-11 items-center justify-center rounded-md text-muted hover:bg-surface-muted hover:text-foreground focus:outline-2 focus:outline-offset-2 focus:outline-accent sm:-mr-2 sm:h-8 sm:w-8"
        >
          <Icon name="close" className="h-4 w-4" />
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
  maxWidth = "max-w-2xl",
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
  maxWidth?: string;
}) {
  const titleId = `sheet-title-${useId()}`;
  const mounted = useDeferredUnmount(open, 180);
  if (!mounted) return null;
  return (
    <Sheet open={open} onClose={onClose} maxWidth={maxWidth} ariaLabelledBy={titleId}>
      <div className="shrink-0 border-b border-edge px-4 py-3">
        <h3 id={titleId} className={cn("font-serif text-[15.5px] leading-tight", danger ? "text-danger" : "text-foreground")}>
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
      <p className="mb-2 font-mono text-[10.5px] uppercase tracking-[0.6px] text-subtle">{label}</p>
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