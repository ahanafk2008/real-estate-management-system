"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { paymentEditAction } from "@/app/actions/payment";
import type { Target } from "@/app/(app)/financial/payments/types";
import type { PaymentMethod } from "@/lib/supabase/types";
import type { ActionResult } from "@/lib/server/errors";
import { Button } from "@/components/ui/button";
import { Field, Input, ActionError } from "@/components/ui/input";
import { cn, formatTaka } from "@/utils/format";

const METHODS: { value: PaymentMethod; label: string }[] = [
  { value: "CASH", label: "Cash" },
  { value: "CHEQUE", label: "Cheque" },
  { value: "BANK", label: "Bank" },
  { value: "MOBILE_BANKING", label: "Mobile Banking" },
];

const METHOD_OPTION_HEIGHT = 44; // listbox row height
const METHOD_LIST_PADDING = 8; // popup py-1 (top + bottom)
const METHOD_LIST_BORDER = 2; // popup 1px border × 2 — `maxHeight` is border-box, so it must be budgeted
const METHOD_LIST_GAP = 4; // trigger → popup spacing (mt-1 / mb-1)
const METHOD_LIST_MAX_HEIGHT = 320; // cap for long lists; anything longer scrolls inside
const METHOD_LIST_MIN_WIDTH = 168; // keeps option rows readable on a narrow trigger
const METHOD_VIEWPORT_GUTTER = 12; // shallowest clearance kept from the viewport edge

/** Viewport-anchored geometry for the portalled popup. */
type MethodPopupCoords = {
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
 * Custom Meridian dropdown for the payment "Method" field.
 * A native <select> pops an OS/browser-rendered menu (Windows Chrome still
 * draws the legacy system list) that cannot be styled, so the trigger and its
 * list are drawn with Meridian surfaces instead. UI only: the same CASH /
 * CHEQUE / BANK / MOBILE_BANKING values are reported through `onChange`, so
 * the initial method, the cheque / mobile-banking conditional groups and the
 * update payload keep receiving exactly what the native select used to supply.
 *
 * The list is portalled to <body> and anchored to the viewport so no scrolling
 * or overflow-hidden ancestor can crop it.
 */
function PaymentMethodSelect({
  id,
  value,
  onChange,
  ariaLabel,
}: {
  id: string;
  value: PaymentMethod;
  onChange: (value: PaymentMethod) => void;
  ariaLabel: string;
}) {
  const listboxId = `${id}-listbox`;
  const selectedIndex = Math.max(
    0,
    METHODS.findIndex((option) => option.value === value)
  );
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<MethodPopupCoords | null>(null);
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
    const chrome = METHOD_LIST_PADDING + METHOD_LIST_BORDER;
    const needed = METHODS.length * METHOD_OPTION_HEIGHT + chrome;
    const below = window.innerHeight - rect.bottom - METHOD_LIST_GAP - METHOD_VIEWPORT_GUTTER;
    const above = rect.top - METHOD_LIST_GAP - METHOD_VIEWPORT_GUTTER;
    const target = Math.min(needed, METHOD_LIST_MAX_HEIGHT);
    const placement = below < target && above > below ? "top" : "bottom";
    const available = placement === "top" ? above : below;
    /* Grows rightwards only and never past the viewport gutter, so a narrow
       trigger still gets readable rows without horizontal overflow. */
    const width = Math.max(
      rect.width,
      Math.min(METHOD_LIST_MIN_WIDTH, window.innerWidth - METHOD_VIEWPORT_GUTTER - rect.left)
    );
    setCoords({
      left: rect.left,
      width,
      top: placement === "top" ? rect.top - METHOD_LIST_GAP : rect.bottom + METHOD_LIST_GAP,
      placement,
      maxHeight: Math.max(Math.min(target, available), METHOD_OPTION_HEIGHT),
    });
  }, []);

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

  function select(nextMethod: PaymentMethod) {
    onChange(nextMethod);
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
      setActiveIndex((index) => Math.min(Math.max(index + step, 0), METHODS.length - 1));
      return;
    }
    if ((event.key === "Home" || event.key === "End") && open) {
      event.preventDefault();
      setActiveIndex(event.key === "Home" ? 0 : METHODS.length - 1);
      return;
    }
    if ((event.key === "Enter" || event.key === " ") && open) {
      // Selects the highlighted row. Prevented so the trigger's click handler
      // does not immediately re-open the list.
      event.preventDefault();
      const option = METHODS[activeIndex];
      if (option) select(option.value);
    }
    // Enter/Space while closed fall through to the trigger's native click.
  }

  // Outside pointer press closes the list (the dialog keeps its own behavior).
  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: PointerEvent) {
      const target = event.target as Node;
      /* The list lives in a portal, so it is not inside containerRef. */
      if (containerRef.current?.contains(target)) return;
      if (listRef.current?.contains(target)) return;
      closeDropdown(false);
    }
    /* Capture phase so scrolling of any ancestor — the dialog body, the page —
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
     scrolled — scrollIntoView would also drag the dialog/page it is anchored
     to when a row sits outside the viewport. */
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
        <span className="truncate">{METHODS[selectedIndex].label}</span>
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
              {METHODS.map((option, index) => {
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

export function EditPaymentForm({
  payment,
  targets,
  preselected,
}: {
  payment: {
    id: string;
    bmrNumber: number;
    customerName: string;
    projectName: string;
    amount: number;
    paymentDate: string;
    method: PaymentMethod;
    receiptNumber: string;
    chequeNumber: string;
    chequeDate: string;
    bankName: string;
    mobileBankingProvider: string;
    transactionReference: string;
    notes: string;
  };
  targets: Target[];
  preselected: Record<string, number>;
}) {
  const router = useRouter();
  const [amount, setAmount] = useState(String(payment.amount));
  const [paymentDate, setPaymentDate] = useState(payment.paymentDate);
  const [method, setMethod] = useState<PaymentMethod>(payment.method);
  const [fields, setFields] = useState({
    receiptNumber: payment.receiptNumber,
    chequeNumber: payment.chequeNumber,
    chequeDate: payment.chequeDate,
    bankName: payment.bankName,
    mobileBankingProvider: payment.mobileBankingProvider,
    transactionReference: payment.transactionReference,
    notes: payment.notes,
  });
  const [selection, setSelection] = useState<Record<string, number>>({ ...preselected });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const methodSelectId = useId();

  const amountNum = Number(amount) || 0;
  const allocated = Object.values(selection).reduce((s, v) => s + (Number(v) || 0), 0);
  const remaining = amountNum - allocated;
  const overAllocated = targets.some(
    (t) => selection[t.key] !== undefined && (selection[t.key] ?? 0) > t.available + 0.005
  );
  const valid =
    amountNum > 0 && !!paymentDate && Object.keys(selection).length > 0 && Math.abs(remaining) < 0.005 && !overAllocated;

  function toggleTarget(key: string, available: number) {
    setSelection((sel) => {
      const next = { ...sel };
      if (next[key] !== undefined) delete next[key];
      else {
        // Never let the selection exceed the payment amount: cap the assigned
        // amount at the unallocated remainder (Allocated <= Payment always).
        const allocated = Object.values(sel).reduce((s, v) => s + (Number(v) || 0), 0);
        const room = Math.round((amountNum - allocated) * 100) / 100;
        if (room <= 0.005) return sel;
        next[key] = Math.round(Math.min(available, room) * 100) / 100;
      }
      return next;
    });
  }

  async function submit() {
    if (!valid) return;
    setBusy(true);
    setError(null);
    const plan = targets
      .filter((t) => selection[t.key] !== undefined)
      .map((t) => ({ type: t.type, targetId: t.targetId, amount: String(selection[t.key]), bmrPropertyId: t.bmrPropertyId }));
    const result: ActionResult<{ paymentId: string }> = await paymentEditAction({
      paymentId: payment.id,
      amount: String(amountNum),
      paymentDate,
      method,
      plan,
      receiptNumber: fields.receiptNumber || null,
      chequeNumber: fields.chequeNumber || null,
      chequeDate: fields.chequeDate || null,
      bankName: fields.bankName || null,
      mobileBankingProvider: fields.mobileBankingProvider || null,
      transactionReference: fields.transactionReference || null,
      notes: fields.notes || null,
    });
    if (!result.ok) {
      setBusy(false);
      setError(result.error.message);
      return;
    }
    router.push(`/financial/payments/${payment.id}`);
  }

  return (
    <div className="space-y-5">
      <div className="rounded-md border border-edge bg-surface-muted px-4 py-3 text-sm">
        <p className="font-semibold text-foreground">
          BMR {payment.bmrNumber} · {payment.customerName}
        </p>
        <p className="text-muted">{payment.projectName}</p>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Receipt number">
          <Input value={fields.receiptNumber} onChange={(e) => setFields((f) => ({ ...f, receiptNumber: e.target.value }))} maxLength={100} />
        </Field>
        <Field label="Amount (৳) *">
          <Input type="number" min="0.01" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </Field>
        <Field label="Payment date *">
          <Input type="date" value={paymentDate} onChange={(e) => setPaymentDate(e.target.value)} />
        </Field>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Method *" htmlFor={methodSelectId}>
          <PaymentMethodSelect
            id={methodSelectId}
            value={method}
            onChange={setMethod}
            ariaLabel="Method"
          />
        </Field>
        <Field label="Notes">
          <Input value={fields.notes} onChange={(e) => setFields((f) => ({ ...f, notes: e.target.value }))} maxLength={1000} />
        </Field>
      </div>

      {method === "CHEQUE" ? (
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Cheque number">
            <Input value={fields.chequeNumber} onChange={(e) => setFields((f) => ({ ...f, chequeNumber: e.target.value }))} maxLength={50} />
          </Field>
          <Field label="Bank name">
            <Input value={fields.bankName} onChange={(e) => setFields((f) => ({ ...f, bankName: e.target.value }))} maxLength={100} />
          </Field>
          <Field label="Cheque date">
            <Input type="date" value={fields.chequeDate} onChange={(e) => setFields((f) => ({ ...f, chequeDate: e.target.value }))} />
          </Field>
        </div>
      ) : null}
      {method === "MOBILE_BANKING" ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Provider">
            <Input value={fields.mobileBankingProvider} onChange={(e) => setFields((f) => ({ ...f, mobileBankingProvider: e.target.value }))} maxLength={50} />
          </Field>
          <Field label="Transaction reference">
            <Input value={fields.transactionReference} onChange={(e) => setFields((f) => ({ ...f, transactionReference: e.target.value }))} maxLength={100} />
          </Field>
        </div>
      ) : null}

      <div>
        <div className="mb-2 grid grid-cols-3 gap-2 rounded-md border border-edge bg-surface-muted p-3 text-sm">
          <div>
            <p className="text-xs text-muted">Payment</p>
            <p className="font-semibold tabular-nums text-foreground">{formatTaka(amountNum)}</p>
          </div>
          <div>
            <p className="text-xs text-muted">Allocated</p>
            <p className="font-semibold tabular-nums text-success">{formatTaka(allocated)}</p>
          </div>
          <div>
            <p className="text-xs text-muted">Remaining</p>
            <p className={"font-semibold tabular-nums " + (remaining > 0 ? "text-warning" : "text-foreground")}>
              {formatTaka(remaining)}
            </p>
          </div>
        </div>

        <div className="max-h-[60vh] divide-y divide-edge overflow-y-auto rounded-md border border-edge">
          {targets.map((t) => {
            const selected = selection[t.key] !== undefined;
            const value = selection[t.key] ?? 0;
            return (
              <div key={t.key} className="flex w-full items-center gap-3 px-3 py-2.5">
                <input
                  type="checkbox"
                  checked={selected}
                  onChange={() => toggleTarget(t.key, t.available)}
                  className="h-4 w-4 shrink-0 accent-accent"
                />
                <div className="min-w-0 flex-1 whitespace-normal break-words">
                  <p className="text-sm font-medium text-foreground">{t.label}</p>
                  <p className="text-xs text-muted">
                    {t.type === "INSTALLMENT" ? "Installment" : t.type === "BOOKING" ? "Booking money" : "Dev charge"} ·
                    available {formatTaka(t.available)}
                  </p>
                </div>
                {selected ? (
                  <div className="w-32 shrink-0">
                    <Input
                      type="number"
                      min="0.01"
                      step="0.01"
                      value={value || ""}
                      onChange={(e) => {
                        const num = Number(e.target.value);
                        setSelection((sel) => {
                          const next = { ...sel };
                          if (!e.target.value || Number.isNaN(num) || num <= 0) delete next[t.key];
                          else next[t.key] = num;
                          return next;
                        });
                      }}
                      className="h-8"
                      aria-label={`Amount for ${t.label}`}
                    />
                  </div>
                ) : null}
              </div>
            );
          })}
          {targets.length === 0 ? (
            <p className="px-3 py-4 text-sm text-muted">No allocatable targets available for this BMR.</p>
          ) : null}
        </div>
      </div>

      <ActionError error={error} />
      <div className="flex justify-end gap-2 border-t border-edge pt-4">
        <Button type="button" variant="secondary" onClick={() => router.back()}>
          Cancel
        </Button>
        <Button type="button" onClick={submit} disabled={busy || !valid}>
          {busy ? "Saving…" : "Save Changes"}
        </Button>
      </div>
    </div>
  );
}