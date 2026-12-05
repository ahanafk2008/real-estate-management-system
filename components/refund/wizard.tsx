"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { refundCreateAction } from "@/app/actions/refund";
import type { PaymentMethod } from "@/lib/supabase/types";
import type { ProfileRow } from "@/lib/repositories/profile.repository";
import type { ActionResult } from "@/lib/server/errors";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea, ActionError } from "@/components/ui/input";
import { ConfirmDialog, ChangeBlock } from "@/components/ui/dialog";
import { cn, formatTaka } from "@/utils/format";

const METHODS: { value: PaymentMethod; label: string }[] = [
  { value: "CASH", label: "Cash" },
  { value: "CHEQUE", label: "Cheque" },
  { value: "BANK", label: "Bank" },
  { value: "MOBILE_BANKING", label: "Mobile Banking" },
];

type RefundOption = { value: string; label: string };

const OPTION_HEIGHT = 44; // listbox row height
const LIST_PADDING = 8; // popup py-1 (top + bottom)
const LIST_BORDER = 2; // popup 1px border × 2 — `maxHeight` is border-box, so it must be budgeted
const LIST_GAP = 4; // trigger → popup spacing (mt-1 / mb-1)
const LIST_MAX_HEIGHT = 320; // cap for long lists; anything longer scrolls inside
const LIST_MIN_WIDTH = 168; // keeps option rows readable on a narrow trigger
const VIEWPORT_GUTTER = 12; // shallowest clearance kept from the viewport edge

/** Viewport-anchored geometry for the portalled popup. */
type PopupCoords = {
  left: number;
  width: number;
  /** Trigger edge the popup is attached to (its top when flipped up). */
  top: number;
  placement: "top" | "bottom";
  maxHeight: number;
};

function ChevronDownIcon(props: React.SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    >
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

function CheckIcon(props: React.SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    >
      <path d="M20 6 9 17l-5-5" />
    </svg>
  );
}

/**
 * Custom Meridian dropdown for the wizard's "Method" and "Approving admin"
 * fields. A native <select> pops an OS/browser-rendered menu (Windows Chrome
 * still draws the legacy system list) that cannot be styled, so the trigger and
 * its list are drawn with Meridian surfaces instead. UI only: the same values —
 * CASH / CHEQUE / BANK / MOBILE_BANKING for the method, profile UUIDs for the
 * approving admin — are reported through `onChange`, so every downstream rule —
 * the wizard validity check, the cheque / mobile-banking conditional groups and
 * the server-action payload — keeps seeing exactly what the native selects used
 * to supply. The empty value ("Select…") stays a regular option for the admin
 * field, matching the native select's default.
 *
 * The list is portalled to <body> and anchored to the viewport: a transformed
 * or overflow-hidden ancestor would otherwise crop a locally-positioned list,
 * and the wizard body can scroll on short viewports. The list flips above the
 * trigger only when that side really has more room and scrolls internally when
 * neither side fits.
 */
function RefundSelect({
  id,
  value,
  options,
  onChange,
  ariaLabel,
}: {
  id: string;
  value: string;
  options: RefundOption[];
  onChange: (value: string) => void;
  ariaLabel: string;
}) {
  const listboxId = `${id}-listbox`;
  const selectedIndex = Math.max(
    0,
    options.findIndex((option) => option.value === value)
  );
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<PopupCoords | null>(null);
  const [activeIndex, setActiveIndex] = useState(-1);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  /* Space is measured on the trigger while opening — so the first paint is
     already positioned — and re-measured on scroll/resize. The list only flips
     above the trigger when that side really has more room, and it never
     exceeds the room left on the chosen side: a short viewport scrolls the
     list internally instead of pushing the menu off-screen. */
  const measure = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const chrome = LIST_PADDING + LIST_BORDER;
    const needed = options.length * OPTION_HEIGHT + chrome;
    const below = window.innerHeight - rect.bottom - LIST_GAP - VIEWPORT_GUTTER;
    const above = rect.top - LIST_GAP - VIEWPORT_GUTTER;
    const target = Math.min(needed, LIST_MAX_HEIGHT);
    const placement = below < target && above > below ? "top" : "bottom";
    const available = placement === "top" ? above : below;
    /* Grows rightwards only and never past the viewport gutter, so a narrow
       trigger still gets readable rows without horizontal overflow. */
    const width = Math.max(
      rect.width,
      Math.min(LIST_MIN_WIDTH, window.innerWidth - VIEWPORT_GUTTER - rect.left)
    );
    setCoords({
      left: rect.left,
      width,
      top: placement === "top" ? rect.top - LIST_GAP : rect.bottom + LIST_GAP,
      placement,
      maxHeight: Math.max(Math.min(target, available), OPTION_HEIGHT),
    });
  }, [options.length]);

  function openDropdown() {
    measure();
    setActiveIndex(selectedIndex);
    setOpen(true);
  }

  function closeDropdown(refocus = false) {
    setOpen(false);
    setActiveIndex(-1);
    if (refocus) triggerRef.current?.focus({ preventScroll: true });
  }

  function select(nextValue: string) {
    onChange(nextValue);
    closeDropdown(true);
  }

  /* Escape is handled on the trigger (and stopped there) so an enclosing
     dialog — which listens for Escape on the document — stays open while the
     list is dismissed. */
  function handleTriggerKeyDown(event: React.KeyboardEvent<HTMLElement>) {
    if (event.key === "Escape") {
      if (!open) return;
      event.preventDefault();
      event.stopPropagation();
      /* React's synthetic stopPropagation() only affects React's own
         delegation; the native Escape keypress still bubbles to the document,
         where the enclosing dialog closes itself. React delegates from
         `document` in the App Router — the same node the dialog listens on —
         so the native event needs stopImmediatePropagation to silence that
         listener too. */
      event.nativeEvent.stopImmediatePropagation();
      closeDropdown(true);
      return;
    }
    if (event.key === "Tab") {
      if (open) closeDropdown(false);
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) {
        openDropdown();
        return;
      }
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActiveIndex((index) => Math.min(Math.max(index + step, 0), options.length - 1));
      return;
    }
    if ((event.key === "Home" || event.key === "End") && open) {
      event.preventDefault();
      setActiveIndex(event.key === "Home" ? 0 : options.length - 1);
      return;
    }
    if ((event.key === "Enter" || event.key === " ") && open) {
      // Selects the highlighted row. Prevented so the trigger's click handler
      // does not immediately re-open the list.
      event.preventDefault();
      const option = options[activeIndex];
      if (option) select(option.value);
    }
    // Enter/Space while closed fall through to the trigger's native click.
  }

  // Outside pointer press closes the list (the page/dialog keeps its own behavior).
  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: PointerEvent) {
      const target = event.target as Node;
      /* The list lives in a portal, so it is not inside containerRef. */
      if (containerRef.current?.contains(target)) return;
      if (listRef.current?.contains(target)) return;
      closeDropdown(false);
    }
    /* Capture phase so scrolling of any ancestor — the wizard body, the page —
       keeps the portalled popup glued to its trigger. Scrolling the list
       itself must not re-measure, and a trigger scrolled clear of the viewport
       dismisses the list rather than anchoring a cramped sliver to it. */
    function reposition(event?: Event) {
      const target = event?.target;
      if (target instanceof Node && listRef.current?.contains(target)) return;
      const rect = triggerRef.current?.getBoundingClientRect();
      if (rect && (rect.bottom < 0 || rect.top > window.innerHeight)) {
        closeDropdown(false);
        return;
      }
      measure();
    }
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("scroll", reposition, true);
    window.addEventListener("resize", reposition);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("scroll", reposition, true);
      window.removeEventListener("resize", reposition);
    };
  }, [open, measure]);

  /* Keep the highlighted row inside the scrolling list. The list itself is
     scrolled — scrollIntoView would also drag the page it is anchored to when
     a row sits outside the viewport. */
  useEffect(() => {
    if (!open) return;
    const list = listRef.current;
    const row = list?.children.item(activeIndex) as HTMLElement | null;
    if (!list || !row) return;
    const listBox = list.getBoundingClientRect();
    const rowBox = row.getBoundingClientRect();
    if (rowBox.top < listBox.top) list.scrollTop -= listBox.top - rowBox.top;
    else if (rowBox.bottom > listBox.bottom) list.scrollTop += rowBox.bottom - listBox.bottom;
  }, [open, activeIndex]);

  return (
    <div ref={containerRef} className="relative w-full">
      <button
        ref={triggerRef}
        type="button"
        id={id}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listboxId}
        aria-activedescendant={
          open && activeIndex >= 0 ? `${listboxId}-option-${activeIndex}` : undefined
        }
        onClick={() => (open ? closeDropdown(false) : openDropdown())}
        onKeyDown={handleTriggerKeyDown}
        className="flex h-11 w-full items-center justify-between gap-2 rounded-[7px] border border-edge bg-surface px-3 text-left text-[13px] text-foreground transition-colors duration-100 hover:border-edge-strong hover:bg-surface-muted focus-visible:border-accent focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent sm:h-[42px]"
      >
        <span className="truncate">{options[selectedIndex]?.label}</span>
        <ChevronDownIcon
          className={cn(
            "h-3.5 w-3.5 shrink-0 text-subtle transition-transform duration-100",
            open && "rotate-180"
          )}
        />
      </button>

      {open && coords
        ? createPortal(
            <div
              ref={listRef}
              id={listboxId}
              role="listbox"
              aria-label={`${ariaLabel} options`}
              onKeyDown={handleTriggerKeyDown}
              className={cn(
                "fixed z-[60] overflow-y-auto overscroll-contain rounded-[7px] border border-edge bg-surface-raised py-1",
                "motion-safe:animate-[slide-up_120ms_var(--ease-default)]"
              )}
              style={{
                left: coords.left,
                width: coords.width,
                maxHeight: coords.maxHeight,
                boxShadow: "var(--shadow-card)",
                transformOrigin: coords.placement === "top" ? "bottom left" : "top left",
                ...(coords.placement === "top"
                  ? { bottom: window.innerHeight - coords.top }
                  : { top: coords.top }),
              }}
            >
              {options.map((option, index) => {
                const isSelected = index === selectedIndex;
                const isActive = index === activeIndex;
                return (
                  <button
                    key={option.value}
                    id={`${listboxId}-option-${index}`}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    tabIndex={-1}
                    onMouseEnter={() => setActiveIndex(index)}
                    onClick={() => select(option.value)}
                    className={cn(
                      "flex min-h-[44px] w-full items-center justify-between gap-2 px-3.5 py-2 text-left text-[13px] transition-colors duration-100",
                      isActive
                        ? "bg-accent-wash text-foreground"
                        : "text-foreground hover:bg-surface-muted"
                    )}
                  >
                    <span className="truncate">{option.label}</span>
                    {isSelected ? <CheckIcon className="h-3.5 w-3.5 shrink-0 text-accent" /> : null}
                  </button>
                );
              })}
            </div>,
            document.body
          )
        : null}
    </div>
  );
}

export type RefundAllocationTarget = {
  allocationId: string;
  label: string;
  amount: number;
};

export type RefundPaymentData = {
  paymentId: string;
  bmrId: string;
  receiptNumber: string;
  bmrNumber: string;
  customerName: string;
  paymentDate: string;
  targets: RefundAllocationTarget[];
  defaultApprover?: string;
};

export function RefundWizard({
  payment,
  admins,
}: {
  payment: RefundPaymentData;
  admins: ProfileRow[];
}) {
  const router = useRouter();
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [method, setMethod] = useState<PaymentMethod>("CASH");
  const [refundDate, setRefundDate] = useState(new Date().toISOString().slice(0, 10));
  const [reason, setReason] = useState("");
  const [approvedBy, setApprovedBy] = useState(payment.defaultApprover ?? "");
  const [fields, setFields] = useState<Record<string, string>>({});
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const methodSelectId = useId();
  const adminSelectId = useId();

  const selectedTargets = payment.targets.filter((t) => selected[t.allocationId]);
  const total = selectedTargets.reduce((s, t) => s + t.amount, 0);
  const valid =
    selectedTargets.length > 0 &&
    total > 0 &&
    !!refundDate &&
    reason.trim().length > 0 &&
    !!approvedBy;

  function toggle(id: string) {
    setSelected((sel) => ({ ...sel, [id]: !sel[id] }));
  }

  async function submit() {
    if (!valid) return;
    setBusy(true);
    setError(null);
    const result: ActionResult<{ refundId: string }> = await refundCreateAction({
      bmrId: payment.bmrId,
      paymentId: payment.paymentId,
      amount: String(total),
      refundDate,
      method,
      reason: reason.trim(),
      approvedBy,
      targetAllocationIds: selectedTargets.map((t) => t.allocationId),
      chequeNumber: fields.chequeNumber || null,
      chequeDate: fields.chequeDate || null,
      bankName: fields.bankName || null,
      mobileBankingProvider: fields.mobileBankingProvider || null,
      transactionReference: fields.transactionReference || null,
    });
    if (!result.ok) {
      setBusy(false);
      setError(result.error.message);
      return;
    }
    router.push(`/financial/refunds/${result.data.refundId}`);
  }

  return (
    <div className="rounded-lg border border-edge bg-surface p-5">
      <div className="mb-4 rounded-md border border-edge bg-surface-muted px-4 py-3 text-sm">
        <p className="font-semibold text-foreground">
          {payment.receiptNumber} · BMR {payment.bmrNumber} · {payment.customerName}
        </p>
        <p className="text-muted">Payment date {payment.paymentDate}</p>
      </div>

      <div className="space-y-4">
        <div>
          <p className="mb-2 text-[13px] font-medium text-foreground">Allocations to refund *</p>
          <div className="divide-y divide-edge overflow-hidden rounded-md border border-edge">
            {payment.targets.map((t) => {
              const on = !!selected[t.allocationId];
              return (
                <label key={t.allocationId} className="flex cursor-pointer items-center gap-3 px-3 py-2.5 hover:bg-surface-muted">
                  <input
                    type="checkbox"
                    checked={on}
                    onChange={() => toggle(t.allocationId)}
                    className="h-4 w-4 accent-accent"
                  />
                  <span className="min-w-0 flex-1 text-sm text-foreground">{t.label}</span>
                  <span className="text-sm font-medium tabular-nums text-foreground">{formatTaka(t.amount)}</span>
                </label>
              );
            })}
            {payment.targets.length === 0 ? (
              <p className="px-3 py-4 text-sm text-muted">
                This payment has no active allocations to refund.
              </p>
            ) : null}
          </div>
          <p className="mt-2 text-sm text-muted">
            Refund total: <strong className="tabular-nums text-danger">{formatTaka(total)}</strong>
          </p>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Refund date *">
            <Input type="date" value={refundDate} onChange={(e) => setRefundDate(e.target.value)} />
          </Field>
          <Field label="Method *" htmlFor={methodSelectId}>
            <RefundSelect
              id={methodSelectId}
              value={method}
              options={METHODS}
              onChange={(next) => setMethod(next as PaymentMethod)}
              ariaLabel="Refund method"
            />
          </Field>
        </div>

        {method === "CHEQUE" ? (
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Cheque number">
              <Input value={fields.chequeNumber ?? ""} onChange={(e) => setFields((f) => ({ ...f, chequeNumber: e.target.value }))} maxLength={50} />
            </Field>
            <Field label="Bank name">
              <Input value={fields.bankName ?? ""} onChange={(e) => setFields((f) => ({ ...f, bankName: e.target.value }))} maxLength={100} />
            </Field>
            <Field label="Cheque date">
              <Input type="date" value={fields.chequeDate ?? ""} onChange={(e) => setFields((f) => ({ ...f, chequeDate: e.target.value }))} />
            </Field>
          </div>
        ) : null}
        {method === "MOBILE_BANKING" ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Provider">
              <Input value={fields.mobileBankingProvider ?? ""} onChange={(e) => setFields((f) => ({ ...f, mobileBankingProvider: e.target.value }))} maxLength={50} />
            </Field>
            <Field label="Transaction reference">
              <Input value={fields.transactionReference ?? ""} onChange={(e) => setFields((f) => ({ ...f, transactionReference: e.target.value }))} maxLength={100} />
            </Field>
          </div>
        ) : null}

        <Field label="Reason *" error={error}>
          <Textarea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={1000} placeholder="Why is this being refunded?" />
        </Field>

        <Field
          label="Approving admin *"
          hint="Refunds require approval from an active admin"
          htmlFor={adminSelectId}
        >
          <RefundSelect
            id={adminSelectId}
            value={approvedBy}
            options={[
              { value: "", label: "Select…" },
              ...admins.map((a) => ({ value: a.id, label: a.full_name })),
            ]}
            onChange={setApprovedBy}
            ariaLabel="Approving admin"
          />
        </Field>

        <ActionError error={error} />
      </div>

      <div className="flex justify-end pt-4">
        <Button type="button" onClick={() => setConfirm(true)} disabled={!valid}>
          Review refund
        </Button>
      </div>

      <ConfirmDialog
        open={confirm}
        onClose={() => setConfirm(false)}
        onConfirm={submit}
        title="Issue this refund?"
        confirmLabel="Issue refund"
        danger
        busy={busy}
      >
        <p>
          <strong>{formatTaka(total)}</strong> will be refunded from{" "}
          <strong>{payment.receiptNumber}</strong> via{" "}
          <strong>{METHODS.find((m) => m.value === method)?.label}</strong>. The selected allocations
          are reversed and the BMR&apos;s outstanding balance increases.
        </p>
        <ul className="mt-2 space-y-1 rounded-md border border-edge p-2 text-sm">
          {selectedTargets.map((t) => (
            <li key={t.allocationId} className="flex justify-between text-foreground">
              <span>{t.label}</span>
              <span className="tabular-nums">{formatTaka(t.amount)}</span>
            </li>
          ))}
        </ul>
        <ChangeBlock label={payment.receiptNumber} current="ACTIVE allocations" next="REFUNDED allocations" />
        <p className="text-xs text-muted">This cannot be undone. Refunds can later be cancelled.</p>
      </ConfirmDialog>
    </div>
  );
}