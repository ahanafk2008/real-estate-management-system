"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { useActionState } from "react";
import { registrationChargeUpdateAction } from "@/app/actions/registration-charge";
import type { ActionResult } from "@/lib/server/errors";
import { CenteredDialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Field, Input, ActionError } from "@/components/ui/input";
import { Money } from "@/components/ui/money";
import {
  REGISTRATION_CHARGE_TYPES,
  REGISTRATION_CHARGE_TYPE_LABELS,
  registrationChargeTypeLabel,
} from "@/lib/registrations/display";
import { cn } from "@/utils/format";

const initialState: ActionResult<{ chargeId: string }> = { ok: false, error: { code: "VALIDATION", message: "" } };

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
 * Meridian dropdown for the Edit form's "Charge type" field. A native <select>
 * pops an OS/browser-rendered menu (Windows Chrome still draws the legacy
 * system list) that cannot be styled, so the trigger and its list are drawn
 * with Meridian surfaces instead. UI only: the chosen value is reported
 * through `onChange` and submitted through a hidden input named `chargeType`,
 * exactly what the native select used to put on the FormData — same values,
 * same order, same server action contract.
 *
 * The caller passes the exact option list the native select rendered,
 * including the preserved persisted value as the first entry whenever the
 * current charge type sits outside the normal selectable taxonomy — so an
 * out-of-options current value is displayed and can only be changed by an
 * explicit selection, never coerced.
 *
 * The list is portalled to <body> and anchored to the viewport: a transformed
 * or overflow-hidden ancestor would otherwise crop a locally-positioned list,
 * and the dialog body can scroll on short viewports. The list flips above the
 * trigger only when that side really has more room and scrolls internally when
 * neither side fits.
 */
function ChargeTypeSelect({
  id,
  value,
  options,
  onChange,
  ariaLabel,
}: {
  id: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
  ariaLabel: string;
}) {
  const listboxId = `${id}-listbox`;
  const selectedIndex = options.findIndex((option) => option.value === value);
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<PopupCoords | null>(null);
  const [activeIndex, setActiveIndex] = useState(-1);
  /* Bumped whenever the highlighted row must be pulled back into view even
     though the index itself does not change — a list the user scrolled by hand
     (or one re-measured smaller on resize) would otherwise leave the highlight
     outside the visible band. A native <select> always keeps it visible. */
  const [scrollTick, setScrollTick] = useState(0);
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
    /* Re-measuring can shrink the list under the highlighted row (short
       viewport), so the sync effect is asked to run again. */
    setScrollTick((tick) => tick + 1);
  }, [options.length]);

  /* Keyboard highlight moves always re-sync the scroll position, even when the
     target row is already the highlighted one. */
  function moveHighlight(target: number) {
    setActiveIndex(target);
    setScrollTick((tick) => tick + 1);
  }

  function openDropdown() {
    measure();
    setActiveIndex(selectedIndex >= 0 ? selectedIndex : 0);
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
      moveHighlight(Math.min(Math.max(activeIndex + step, 0), options.length - 1));
      return;
    }
    if ((event.key === "Home" || event.key === "End") && open) {
      event.preventDefault();
      moveHighlight(event.key === "Home" ? 0 : options.length - 1);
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

  // Outside pointer press closes the list (the page keeps its own behavior).
  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: PointerEvent) {
      const target = event.target as Node;
      /* The list lives in a portal, so it is not inside containerRef. */
      if (containerRef.current?.contains(target)) return;
      if (listRef.current?.contains(target)) return;
      closeDropdown(false);
    }
    /* Capture phase so scrolling of any ancestor — the page body — keeps the
       portalled popup glued to its trigger. Scrolling the list itself must not
       re-measure, and a trigger scrolled clear of the viewport dismisses the
       list rather than anchoring a cramped sliver to it. */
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
     a row sits outside the viewport. `scrollTick` makes the effect re-run for
     highlight moves that keep the same index (Home on row 0, or a row the user
     scrolled away by hand), which a native <select> would also re-reveal. */
  useEffect(() => {
    if (!open) return;
    const list = listRef.current;
    const row = list?.children.item(activeIndex) as HTMLElement | null;
    if (!list || !row) return;
    const listBox = list.getBoundingClientRect();
    const rowBox = row.getBoundingClientRect();
    if (rowBox.top < listBox.top) list.scrollTop -= listBox.top - rowBox.top;
    else if (rowBox.bottom > listBox.bottom) list.scrollTop += rowBox.bottom - listBox.bottom;
  }, [open, activeIndex, scrollTick]);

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
        <span className="truncate">{options[selectedIndex]?.label ?? value}</span>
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

export interface RegistrationChargeEditTarget {
  id: string;
  chargeType: string;
  description: string | null;
  amount: number;
  paidAmount: number;
  dueDate: string | null;
  bmrNumber: number | null;
}

export function RegistrationChargeEditSheet({
  charge,
  open,
  onClose,
}: {
  charge: RegistrationChargeEditTarget | null;
  open: boolean;
  onClose: () => void;
}) {
  if (!charge) return null;
  // Remount on every open/charge change so the amount input re-initialises
  // from the server-authoritative row without setState-in-effect sync.
  return (
    <RegistrationChargeEditSheetInner
      key={`${charge.id}:${open ? "open" : "closed"}`}
      charge={charge}
      open={open}
      onClose={onClose}
    />
  );
}

function RegistrationChargeEditSheetInner({
  charge,
  open,
  onClose,
}: {
  charge: RegistrationChargeEditTarget;
  open: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const chargeTypeId = useId();
  const [state, formAction, pending] = useActionState(registrationChargeUpdateAction, initialState);
  const errorMessage = state && !state.ok ? (state.error?.message ?? null) : null;
  const [amountInput, setAmountInput] = useState(charge.amount.toFixed(2));
  /* Same initial value the native select submitted (its defaultValue); only an
     explicit selection through the dropdown changes it afterwards. */
  const [chargeType, setChargeType] = useState(charge.chargeType);
  /* Exactly the option list the native <select> rendered: the persisted value
     first whenever it sits outside the normal selectable taxonomy (it must
     stay visible and selectable, never silently coerced), then the normal
     values in their exact order and labels. */
  const CHARGE_TYPE_OPTIONS: { value: string; label: string }[] = [
    ...(!REGISTRATION_CHARGE_TYPES.includes(charge.chargeType as never)
      ? [{ value: charge.chargeType, label: registrationChargeTypeLabel(charge.chargeType) }]
      : []),
    ...REGISTRATION_CHARGE_TYPES.map((t) => ({
      value: t,
      label: REGISTRATION_CHARGE_TYPE_LABELS[t],
    })),
  ];

  useEffect(() => {
    if (state.ok) {
      onClose();
      router.refresh();
    }
  }, [state, onClose, router]);

  const parsed = Number(amountInput);
  const newAmount = Number.isFinite(parsed) && amountInput !== "" ? parsed : null;
  const belowPaid = newAmount !== null && newAmount < charge.paidAmount;
  const resultingOutstanding =
    newAmount !== null && !belowPaid ? Math.max(newAmount - charge.paidAmount, 0) : null;
  const invalid = newAmount === null || newAmount <= 0;

  return (
    <CenteredDialog
      open={open}
      onClose={onClose}
      title="Edit registration charge"
      maxWidth="max-w-md"
      footer={
        <>
          <Button type="button" variant="secondary" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button type="submit" form="registration-charge-edit-form" disabled={pending || belowPaid || invalid}>
            {pending ? "Saving…" : "Save Changes"}
          </Button>
        </>
      }
    >
      <form id="registration-charge-edit-form" action={formAction} className="space-y-4">
        <input type="hidden" name="chargeId" value={charge.id} />
        {/* The custom control does not participate in FormData; this hidden
            input carries the same `chargeType` field the native select used to
            submit to registrationChargeUpdateAction. It starts as the exact
            persisted value and only an explicit user selection changes it. */}
        <input type="hidden" name="chargeType" value={chargeType} />
        <div className="grid grid-cols-2 gap-3 rounded-[10px] border border-edge-soft bg-surface-muted px-4 py-3">
          <div>
            <p className="font-mono text-[10px] uppercase tracking-[0.6px] text-subtle">Current amount</p>
            <p className="mt-0.5 text-[14px] font-medium text-foreground">
              <Money value={charge.amount} />
            </p>
          </div>
          <div>
            <p className="font-mono text-[10px] uppercase tracking-[0.6px] text-subtle">Amount already paid</p>
            <p className="mt-0.5 text-[14px] font-medium text-foreground">
              <Money value={charge.paidAmount} tone="positive" />
            </p>
          </div>
          <div>
            <p className="font-mono text-[10px] uppercase tracking-[0.6px] text-subtle">New amount</p>
            <p className="mt-0.5 text-[14px] font-medium text-foreground">
              {newAmount !== null && !invalid ? <Money value={newAmount} /> : "—"}
            </p>
          </div>
          <div>
            <p className="font-mono text-[10px] uppercase tracking-[0.6px] text-subtle">Resulting outstanding</p>
            <p className="mt-0.5 text-[14px] font-medium text-foreground">
              {resultingOutstanding !== null ? (
                <Money value={resultingOutstanding} tone={resultingOutstanding > 0 ? "brick" : "positive"} />
              ) : (
                "—"
              )}
            </p>
          </div>
        </div>
        <p className="text-[12px] text-muted">
          Posted payments are never edited. The outstanding balance is recalculated from the payment ledger after
          saving; every change is written to the audit log.
        </p>

        <Field label="Charge type *" htmlFor={chargeTypeId}>
          <ChargeTypeSelect
            id={chargeTypeId}
            value={chargeType}
            options={CHARGE_TYPE_OPTIONS}
            onChange={setChargeType}
            ariaLabel="Charge type"
          />
        </Field>
        <Field label="Description">
          <Input name="description" maxLength={500} defaultValue={charge.description ?? ""} />
        </Field>
        <Field
          label="New amount (৳) *"
          error={belowPaid ? `New amount cannot be below the already-paid amount (৳${charge.paidAmount.toFixed(2)}).` : errorMessage}
        >
          <Input
            name="amount"
            type="number"
            min="0.01"
            step="0.01"
            required
            value={amountInput}
            onChange={(e) => setAmountInput(e.target.value)}
          />
        </Field>
        {belowPaid ? (
          <p className="rounded-[8px] border border-brick/30 bg-brick/5 px-3 py-2 text-[12.5px] text-brick">
            A payable amount cannot silently drop below what the customer has already paid. Record a refund or a
            controlled correction through the payment ledger first, then adjust this charge.
          </p>
        ) : null}
        <Field label="Reason for this correction *">
          <Input name="reason" maxLength={500} required placeholder="Recorded in the audit history" />
        </Field>
        <Field label="Due date">
          <Input name="dueDate" type="date" defaultValue={charge.dueDate ?? ""} />
        </Field>
        <ActionError error={belowPaid ? null : errorMessage} />

      </form>
    </CenteredDialog>
  );
}
