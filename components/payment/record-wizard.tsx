"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { paymentRecordAction } from "@/app/actions/payment";
import type { Target } from "@/app/(app)/financial/payments/types";
import type { PaymentMethod } from "@/lib/supabase/types";
import { PAYMENT_RECORD_FAILURE } from "@/lib/services/payment-failure";
import { isPositiveAmount } from "@/lib/payments/amount";
import { Stepper } from "@/components/ui/stepper";
import { Button } from "@/components/ui/button";
import { Field, Input, ActionError } from "@/components/ui/input";
import { FinancialSummary } from "@/components/ui/money";
import { useMessages } from "@/components/i18n/locale-provider";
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
 * Custom Meridian dropdown for the wizard's "Method" field.
 * A native <select> pops an OS/browser-rendered menu (Windows Chrome still
 * draws the legacy system list) that cannot be styled, so the trigger and its
 * list are drawn with Meridian surfaces instead. UI only: the same CASH /
 * CHEQUE / BANK / MOBILE_BANKING values are reported through `onChange`, so
 * every downstream rule — the step validity, the cheque / mobile-banking
 * conditional groups and the server-action payload — keeps seeing exactly what
 * the native select used to supply.
 *
 * The list is portalled to <body> and anchored to the viewport: the wizard is
 * also mounted inside dialogs (BMR record-payment sheet, installment row
 * action) whose body scrolls and whose panel is both transformed and
 * overflow-hidden, either of which would otherwise crop a locally-positioned
 * list to a couple of rows.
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

/* What the Allocation step currently holds: which targets this payment funds,
   and — as the raw text of the row's amount field — how much goes to each.
   Key presence is the selection (the checkbox); the text is the editable
   amount. The text is kept verbatim so an in-progress edit ("" after clearing
   the field, "0" on the way to "0.5", …) is never mistaken for a deselection:
   the amount input must behave like any other form field. Numbers are parsed
   from the text wherever one is needed (totals, validation, submission), so
   the allocation still has exactly one source of truth. */
type Selection = Record<string, string>;

/** The amount a raw allocation text currently names, or null while it names
 *  none yet ("", "0.", "1e", "-" …). Such a text contributes nothing to the
 *  allocated total and keeps the step incomplete, but it never touches the
 *  row's selection or the input that holds it. */
function parseAmount(text: string): number | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const num = Number(trimmed);
  return Number.isFinite(num) && num > 0 ? num : null;
}

export type RecordPaymentInitial = {
  bmrId: string;
  bmrNumber: string;
  customerName: string;
  projectName: string;
  scheduleSource: string;
  ledger: { payable: number; paid: number; remaining: number };
  targets: Target[];
};

export function RecordPaymentWizard({
  initial,
  originatingInstallmentId,
}: {
  initial: RecordPaymentInitial;
  originatingInstallmentId?: string;
}) {
  const router = useRouter();
  const messages = useMessages();
  const [step, setStep] = useState(0);
  const [amount, setAmount] = useState("");
  /* D-5: whether the admin has edited the amount at all. A pristine empty
     field leaves Continue disabled without shouting; once touched, clearing it
     is explained by the same validation message as any other bad value. */
  const [amountTouched, setAmountTouched] = useState(false);
  const [paymentDate, setPaymentDate] = useState(new Date().toISOString().slice(0, 10));
  const [method, setMethod] = useState<PaymentMethod>("CASH");
  const [methodFields, setMethodFields] = useState<Record<string, string>>({});
  const [receiptNumber, setReceiptNumber] = useState("");
  const [notes, setNotes] = useState("");
  const [selection, setSelection] = useState<Selection>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const methodSelectId = useId();
  /** D-5: the id the amount input's aria-describedby resolves to. */
  const amountErrorId = useId();
  const stepHeadingRef = useRef<HTMLHeadingElement>(null);
  const wizardActionsRef = useRef<HTMLDivElement>(null);
  const previousButtonRef = useRef<HTMLButtonElement>(null);
  /** D-1: target of the post-failure focus move (top of the Review step). */
  const reviewErrorRef = useRef<HTMLParagraphElement>(null);
  /* D3 keyboard bypass: the allocation step renders one checkbox per target
     (≈45 rows), so keyboard users would otherwise Tab through every row to
     reach Previous / Continue. The skip link below jumps straight to the
     wizard actions. The container keeps id="wizard-actions" + tabIndex={-1}
     as the semantic anchor target (outside the Tab order); activation moves
     focus to the first action button so the next Tab lands on Continue. */
  const handleSkipInstallments = useCallback(
    (event: React.MouseEvent<HTMLAnchorElement>) => {
      event.preventDefault();
      if (previousButtonRef.current) {
        previousButtonRef.current.focus();
      } else {
        wizardActionsRef.current?.focus();
      }
    },
    []
  );
  /* Keyboard focus follows the step. Continue/Previous/stepper clicks can
     unmount or disable the control that held focus (a newly disabled Continue
     is blurred by the browser), which would drop the user onto <body>. The
     step heading is tabIndex={-1} — programmatically focusable but outside the
     Tab order — so focus lands at the new step's entry point and screen-reader
     users hear which step is now showing. The mount render is skipped
     (previousStepRef starts at the mount step), so page load never steals
     focus, and a failed submit never changes the step (see submit), so it
     leaves focus to the error effect below instead. */
  const previousStepRef = useRef(step);
  useEffect(() => {
    if (previousStepRef.current === step) return;
    previousStepRef.current = step;
    stepHeadingRef.current?.focus();
  }, [step]);

  /* D-1: a failed submission stays on Review and moves focus to the
     role="alert" banner at the top of the step, so the rejection is both
     announced and reachable. submit() clears the message before every
     attempt, which runs this effect once per failure — even when a retry
     reproduces the identical text — and never fires on ordinary step
     navigation, leaving focus where the user put it. */
  useEffect(() => {
    if (!error) return;
    reviewErrorRef.current?.focus();
  }, [error]);

  const steps = ["Payment information", "Method details", "Allocation", "Review"];
  const paymentAmount = Number(amount) || 0;
  /* D-5: the Payment information step answers exactly the question the server's
     requireAmount will ask — positive amount, at most 2 decimal places — using
     the same shared rule (lib/payments/amount) against the raw text the admin
     typed. "1500.005" / "0.001" are therefore refused here, before Method
     details, instead of walking into an unusable Allocation step or surfacing
     as a server error at submission time. */
  const amountIsValid = isPositiveAmount(amount);
  /* The message appears as soon as the touched text is not a valid amount and
     clears the moment it is, so both entering and correcting a value get
     immediate feedback. */
  const amountError =
    amountIsValid || (!amountTouched && amount === "")
      ? null
      : "Enter a positive amount with no more than 2 decimal places.";
  // Temporary allocation UI state only — after submission the database ledger
  // (payments + payment_allocations) remains authoritative.
  const allocatedPaymentAmount = Object.values(selection).reduce(
    (s, v) => s + (parseAmount(v) ?? 0),
    0
  );
  const unallocatedPaymentAmount = paymentAmount - allocatedPaymentAmount;

  const methodNeedsDetails = method === "CHEQUE" || method === "MOBILE_BANKING";

  function round2(n: number) {
    return Math.round(n * 100) / 100;
  }

  // The BMR's outstanding allocatable balance: the sum of every allocation
  // target the server still accepts (booking money, installments, and
  // development charges with a remaining balance). The server-side
  // apply_allocation_plan caps every allocation at the target's remaining
  // balance and requires the plan total to equal the payment amount, so a
  // payment above this balance has no legal allocation plan and would be
  // rejected — overpayments are not a supported business rule. The wizard
  // therefore blocks the amount here, before the allocation step, instead of
  // letting the admin walk into an unallocatable payment.
  const totalAllocatable = round2(initial.targets.reduce((s, t) => s + t.available, 0));
  const amountExceedsBalance = paymentAmount > totalAllocatable + 0.005;
  /* A LEGACY_PENDING BMR has no allocatable targets because its historical
     schedule has not been reconstructed yet — not because its balance is
     zero. Only a generated schedule with no remaining targets is fully paid. */
  const isLegacyPending = initial.scheduleSource === "LEGACY_PENDING";
  const hasNoOutstandingBalance = initial.targets.length === 0 && !isLegacyPending;

  function toggleTarget(key: string, available: number) {
    setSelection((sel) => {
      const next = { ...sel };
      if (next[key] !== undefined) {
        delete next[key];
      } else {
        // The allocation state may only ever contain amounts the current
        // payment can cover: cap the assignment at the unallocated remainder
        // so Allocated <= Payment always holds.
        const allocated = Object.values(sel).reduce((s, v) => s + (parseAmount(v) ?? 0), 0);
        const room = round2(paymentAmount - allocated);
        if (room <= 0.005) return sel;
        next[key] = String(round2(Math.min(available, room)));
      }
      return next;
    });
  }

  // "Auto-distribute payment": distribute the current payment amount
  // sequentially across the installments (targets are ordered earliest
  // installment first), funding each installment's remaining balance with as
  // much of the payment as is left. This never allocates more than the
  // payment and never more than an installment's remaining balance.
  function autoDistributePayment() {
    setSelection(() => {
      const next: Selection = {};
      let remainingPayment = round2(paymentAmount);
      for (const t of initial.targets) {
        if (remainingPayment <= 0.005) break;
        if (t.type !== "INSTALLMENT" || t.available <= 0) continue;
        const allocation = round2(Math.min(remainingPayment, t.available));
        if (allocation > 0) {
          next[t.key] = String(allocation);
          remainingPayment = round2(remainingPayment - allocation);
        }
      }
      return next;
    });
  }

  /* D-4: an amount edit stores exactly what the field reports — empty and
     half-typed values included. The row keeps its selection, so its input,
     its focus and its place in the tab order all survive a clear-and-retype.
     Validity is derived on read; it is never enforced by destroying the
     control. */
  function setTargetAmount(key: string, value: string) {
    setSelection((sel) => (sel[key] === undefined ? sel : { ...sel, [key]: value }));
  }

  /* D-4 commit point: once the field is left, park an unusable entry as ""
     (the row stays selected and the input stays mounted) and normalise a
     usable one to the ≤ 2-decimal shape the server accepts — the same
     precision the previous number-valued state produced at submit time. */
  function commitTargetAmount(key: string, value: string) {
    const parsed = parseAmount(value);
    const normalized = parsed === null ? "" : String(round2(parsed));
    setSelection((sel) =>
      sel[key] === undefined || sel[key] === normalized ? sel : { ...sel, [key]: normalized }
    );
  }

  const canNext = useMemo(() => {
    if (step === 0) return amountIsValid && !!paymentDate && !amountExceedsBalance;
    if (step === 1) {
      if (method === "CHEQUE") return !!(methodFields.chequeNumber && methodFields.bankName);
      if (method === "MOBILE_BANKING")
        return !!(methodFields.mobileBankingProvider && methodFields.transactionReference);
      return true;
    }
    if (step === 2) {
      const overAllocated = initial.targets.some(
        (t) => (parseAmount(selection[t.key] ?? "") ?? 0) > t.available + 0.005
      );
      // An empty or half-typed amount makes the step incomplete (Continue
      // stays disabled) without disturbing the row that is being edited.
      const incomplete = initial.targets.some(
        (t) => selection[t.key] !== undefined && parseAmount(selection[t.key] ?? "") === null
      );
      return (
        paymentAmount > 0 &&
        Object.keys(selection).length > 0 &&
        !incomplete &&
        Math.abs(unallocatedPaymentAmount) < 0.005 &&
        !overAllocated
      );
    }
    return true;
  }, [step, amountIsValid, paymentAmount, paymentDate, method, methodFields, selection, unallocatedPaymentAmount, amountExceedsBalance, initial.targets]);

  async function submit() {
    setBusy(true);
    setError(null);
    const plan = initial.targets
      .filter((t) => selection[t.key] !== undefined)
      .map((t) => ({
        type: t.type,
        targetId: t.targetId,
        // canNext (step 2) only lets the wizard reach Review with every
        // selection naming a positive amount; the normalised value sent here
        // matches the ≤ 2-decimal precision the server requires.
        amount: String(round2(parseAmount(selection[t.key] ?? "") ?? 0)),
        bmrPropertyId: t.bmrPropertyId,
      }));
    /* D-1 + D-3: the action resolves failures with sanitized, user-facing
     copy (raw diagnostics stay in the server log), and a rejected promise —
     network drop, server restart — is folded into the same generic message
     so no failure path is silent. Either way the wizard stays on Review and
     focus lands on the alert; only success navigates away. */
    const result = await paymentRecordAction({
      bmrId: initial.bmrId,
      // D-5: only an amount the server rule accepts can reach Review, so the
      // validated text itself is submitted — the server checks byte-for-byte
      // what the admin typed (no Number → String round-trip that could rename
      // a valid value, e.g. an exponent or an out-of-range float).
      amount: amount.trim(),
      paymentDate,
      method,
      plan,
      receiptNumber: receiptNumber || null,
      notes: notes || null,
      chequeNumber: methodFields.chequeNumber || null,
      chequeDate: methodFields.chequeDate || null,
      bankName: methodFields.bankName || null,
      mobileBankingProvider: methodFields.mobileBankingProvider || null,
      transactionReference: methodFields.transactionReference || null,
    });
    if (!result) {
      setBusy(false);
      setError(PAYMENT_RECORD_FAILURE.unexpected);
      return;
    }
    if (!result.ok) {
      // Stay on Review (step 3): the alert below the heading announces the
      // failure instead of dumping the user onto Allocation with no feedback.
      setBusy(false);
      setError(result.error.message);
      return;
    }
    router.push(`/financial/payments/${result.data.paymentId}`);
  }

  const selectedTargets = initial.targets.filter((t) => selection[t.key] !== undefined);

  return (
    <div className="rounded-lg border border-edge bg-surface p-5">
      <div className="mb-5 border-b border-edge pb-4">
        <p className="text-sm text-muted">
          BMR <span className="font-semibold text-foreground">{initial.bmrNumber}</span> ·{" "}
          {initial.customerName} · {initial.projectName}
        </p>
        {isLegacyPending ? (
          <p className="mt-3 rounded-md border border-edge bg-surface-muted px-4 py-3 text-sm text-muted">
            {messages.payments.legacyPendingSummary}
          </p>
        ) : (
          <FinancialSummary
            payable={initial.ledger.payable}
            paid={initial.ledger.paid}
            remaining={initial.ledger.remaining}
            remainingLabel="Total Outstanding Balance"
            compact
          />
        )}
      </div>

      <Stepper steps={steps} current={step} onStepClick={setStep} isStepClickable={(i) => i <= step} />

      <div className="mt-6">
        {/* Step landmark: tabIndex={-1} keeps it out of the Tab order while
            letting the step-transition effect focus it; the sr-only prefix
            gives screen readers the step number as well as the name. */}
        <h2
          ref={stepHeadingRef}
          tabIndex={-1}
          className="mb-4 text-sm font-semibold text-foreground focus:outline-none"
        >
          <span className="sr-only">
            Step {step + 1} of {steps.length}:{" "}
          </span>
          {steps[step]}
        </h2>
        {step === 0 ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Amount (৳) *" error={amountError} errorId={amountErrorId}>
              <Input
                type="number"
                min="0.01"
                step="0.01"
                value={amount}
                onChange={(e) => {
                  setAmountTouched(true);
                  setAmount(e.target.value);
                }}
                placeholder="0.00"
                aria-invalid={amountError ? true : undefined}
                aria-describedby={amountError ? amountErrorId : undefined}
              />
            </Field>
            <Field label="Payment date *">
              <Input type="date" value={paymentDate} onChange={(e) => setPaymentDate(e.target.value)} />
            </Field>
            <Field label="Method *" htmlFor={methodSelectId}>
              <PaymentMethodSelect
                id={methodSelectId}
                value={method}
                onChange={setMethod}
                ariaLabel="Method"
              />
            </Field>
            <Field label="Receipt number">
              <Input
                value={receiptNumber}
                onChange={(e) => setReceiptNumber(e.target.value)}
                maxLength={100}
              />
            </Field>
            <Field label="Notes">
              <Input value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={1000} />
            </Field>
            {amountIsValid && amountExceedsBalance ? (
              <div className="rounded-md border border-danger/30 bg-danger-soft px-4 py-3 text-sm text-danger sm:col-span-2">
                {isLegacyPending
                  ? messages.payments.legacyPendingBlock
                  : hasNoOutstandingBalance
                    ? "This BMR has no outstanding balance. A payment cannot be recorded because there are no unpaid obligations."
                    : `Payment exceeds the outstanding balance of ${formatTaka(totalAllocatable)}. A payment cannot be recorded for more than the BMR's unpaid obligations.`}
              </div>
            ) : null}
          </div>
        ) : null}

        {step === 1 ? (
          methodNeedsDetails ? (
            method === "CHEQUE" ? (
              <div className="grid gap-4 sm:grid-cols-3">
                <Field label="Cheque number *">
                  <Input
                    value={methodFields.chequeNumber ?? ""}
                    onChange={(e) => setMethodFields((f) => ({ ...f, chequeNumber: e.target.value }))}
                    maxLength={50}
                  />
                </Field>
                <Field label="Bank name *">
                  <Input
                    value={methodFields.bankName ?? ""}
                    onChange={(e) => setMethodFields((f) => ({ ...f, bankName: e.target.value }))}
                    maxLength={100}
                  />
                </Field>
                <Field label="Cheque date">
                  <Input
                    type="date"
                    value={methodFields.chequeDate ?? ""}
                    onChange={(e) => setMethodFields((f) => ({ ...f, chequeDate: e.target.value }))}
                  />
                </Field>
              </div>
            ) : (
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Provider *">
                  <Input
                    value={methodFields.mobileBankingProvider ?? ""}
                    onChange={(e) => setMethodFields((f) => ({ ...f, mobileBankingProvider: e.target.value }))}
                    maxLength={50}
                    placeholder="e.g. bKash, Nagad"
                  />
                </Field>
                <Field label="Transaction reference *">
                  <Input
                    value={methodFields.transactionReference ?? ""}
                    onChange={(e) => setMethodFields((f) => ({ ...f, transactionReference: e.target.value }))}
                    maxLength={100}
                  />
                </Field>
              </div>
            )
          ) : (
            <p className="text-sm text-muted">No additional details required for {METHODS.find((m) => m.value === method)?.label}.</p>
          )
        ) : null}

        {step === 2 ? (
          <div className="relative space-y-4">
            <div className="grid grid-cols-3 gap-2 rounded-md border border-edge bg-surface-muted p-3 text-sm">
              <div>
                <p className="text-xs text-muted">Current Payment</p>
                <p className="font-semibold tabular-nums text-foreground">{formatTaka(paymentAmount)}</p>
              </div>
              <div>
                <p className="text-xs text-muted">Allocated</p>
                <p className="font-semibold tabular-nums text-success">{formatTaka(allocatedPaymentAmount)}</p>
              </div>
              <div>
                <p className="text-xs text-muted">Unallocated</p>
                <p
                  className={
                    "font-semibold tabular-nums " +
                    (unallocatedPaymentAmount < -0.005
                      ? "text-danger"
                      : unallocatedPaymentAmount > 0.005
                        ? "text-warning"
                        : "text-foreground")
                  }
                >
                  {formatTaka(unallocatedPaymentAmount)}
                </p>
              </div>
            </div>

            {unallocatedPaymentAmount < -0.005 ? (
              <p className="text-xs text-danger">
                Allocated exceeds the payment amount by {formatTaka(Math.abs(unallocatedPaymentAmount))}. Reduce one or
                more allocation amounts.
              </p>
            ) : null}

            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <p className="text-xs text-muted">
                Select where this payment goes. The full amount must be allocated before continuing.
                &quot;Auto-distribute payment&quot; automatically applies this payment to installments from the
                earliest unpaid installment onward — including partial amounts. All targets also accept manually
                entered partial amounts.
              </p>
              <Button
                type="button"
                variant="secondary"
                onClick={autoDistributePayment}
                disabled={paymentAmount <= 0 || !initial.targets.some((t) => t.type === "INSTALLMENT" && t.available > 0)}
                className="w-full shrink-0 sm:w-auto"
              >
                Auto-distribute payment
              </Button>
            </div>

            <a
              href="#wizard-actions"
              onClick={handleSkipInstallments}
              className="sr-only focus:not-sr-only focus:absolute focus:left-0 focus:top-0 focus:z-10 focus:rounded-[4px] focus:bg-accent-strong focus:px-3.5 focus:py-2 focus:text-[12.8px] focus:font-medium focus:text-accent-foreground focus:outline-2 focus:outline-offset-2 focus:outline-accent"
            >
              Skip installment list
            </a>

            <ul
              aria-label="Allocation targets"
              className="divide-y divide-edge overflow-hidden rounded-md border border-edge list-none m-0 p-0"
            >
              {initial.targets.map((t) => {
                const amountText = selection[t.key];
                const selected = amountText !== undefined;
                const amount = parseAmount(amountText ?? "");
                const tooMuch = (amount ?? 0) > t.available;
                const isOriginatingInstallment =
                  originatingInstallmentId &&
                  t.type === "INSTALLMENT" &&
                  t.targetId === originatingInstallmentId;
                return (
                  <li
                    key={t.key}
                    className={
                      "flex items-start gap-3 px-3 py-2.5 " +
                      (isOriginatingInstallment
                        ? "bg-accent-wash/50 border-l-2 border-accent-strong"
                        : "")
                    }
                  >
                    <input
                      type="checkbox"
                      checked={selected}
                      onChange={() => toggleTarget(t.key, t.available)}
                      className="mt-0.5 h-4 w-4 shrink-0 accent-accent"
                      aria-label={`Allocate to ${t.label}`}
                    />
                    <div className="min-h-0 min-w-0 flex-1">
                      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                        {/* whitespace-nowrap clipped long target labels inside
                            the overflow-hidden list (LI self-overflow 512px at
                            320px with an 80-char token while document overflow
                            stayed 0). min-w-0 + break-words lets the label wrap
                            and the Available figure flow to the next line. */}
                        <p className="min-w-0 break-words text-sm font-medium text-foreground">{t.label}</p>
                        <p className="shrink-0 whitespace-nowrap text-xs text-muted">Available {formatTaka(t.available)}</p>
                        {isOriginatingInstallment && (
                          <span className="whitespace-nowrap text-[10px] font-medium px-1.5 py-0.5 rounded bg-accent-wash text-accent-strong">
                            Originating installment
                          </span>
                        )}
                      </div>
                      {selected && !t.fixed ? (
                        <div className="mt-1.5 max-w-32">
                          {/* D-4: the input mirrors the raw amount text, so the
                              field stays mounted, keeps focus and keeps the
                              browser's own in-progress number editing ("0" on
                              the way to "0.5") while the admin retypes. */}
                          <Input
                            type="number"
                            min="0.01"
                            step="0.01"
                            value={amountText ?? ""}
                            onChange={(e) => setTargetAmount(t.key, e.target.value)}
                            onBlur={(e) => commitTargetAmount(t.key, e.target.value)}
                            className="h-8 w-full"
                            aria-label={`Amount for ${t.label}`}
                          />
                        </div>
                      ) : selected ? (
                        <p className="mt-0.5 text-sm font-medium tabular-nums text-foreground">
                          {formatTaka(t.available)}
                        </p>
                      ) : (
                        <p className="mt-0.5 text-xs text-subtle">Not selected · ৳0</p>
                      )}
                      {selected && tooMuch ? (
                        <p className="mt-1 text-xs text-danger">Exceeds available</p>
                      ) : null}
                    </div>
                  </li>
                );
              })}
              {initial.targets.length === 0 ? (
                <li className="px-3 py-4 text-sm text-muted list-none">
                  {isLegacyPending
                    ? messages.payments.legacyPendingEmpty
                    : "Nothing left to allocate — this BMR has no unpaid obligations."}
                </li>
              ) : null}
            </ul>
          </div>
        ) : null}

        {step === 3 ? (
          <div className="space-y-4">
            {/* D-1: the failure banner leads the Review panel — above the
                summary it describes — so a rejected submission is announced
                (role="alert") and focused before anything else. */}
            <ActionError error={error} ref={reviewErrorRef} />
            <div className="rounded-md border border-edge">
              <div className="border-b border-edge px-4 py-2.5 text-sm">
                <span className="text-muted">Current Payment </span>
                <span className="font-semibold text-foreground">{formatTaka(paymentAmount)}</span>
                <span className="text-muted"> · {METHODS.find((m) => m.value === method)?.label} · {paymentDate}</span>
              </div>
              <ul className="divide-y divide-edge">
                {selectedTargets.map((t) => (
                  <li key={t.key} className="flex items-center justify-between gap-3 px-4 py-2 text-sm">
                    {/* min-w-0 + break-words keeps a long target label inside
                        the review card (80-char token pushed the document to
                        455px at 320px); the amount keeps shrink-0 so Money
                        never wraps or clips. */}
                    <span className="min-w-0 break-words text-foreground">{t.label}</span>
                    <span className="shrink-0 font-medium tabular-nums text-foreground">{formatTaka(parseAmount(selection[t.key] ?? "") ?? 0)}</span>
                  </li>
                ))}
              </ul>
              <div className="flex items-center justify-between border-t border-edge bg-surface-muted px-4 py-2.5 text-sm font-semibold">
                <span className="text-foreground">Total allocated</span>
                <span className="tabular-nums text-foreground">{formatTaka(allocatedPaymentAmount)}</span>
              </div>
            </div>
            {notes ? <p className="break-words text-sm text-muted">Notes: {notes}</p> : null}
          </div>
        ) : null}
      </div>

      <div
        ref={wizardActionsRef}
        id="wizard-actions"
        tabIndex={-1}
        className="mt-6 flex items-center justify-between border-t border-edge pt-4 focus:outline-none"
      >
        <Button
          ref={previousButtonRef}
          type="button"
          variant="secondary"
          className="min-h-11 sm:min-h-0"
          onClick={() => (step === 0 ? router.back() : setStep(step - 1))}
        >
          {step === 0 ? "Back" : "Previous"}
        </Button>
        {step < 3 ? (
          <Button type="button" className="min-h-11 sm:min-h-0" onClick={() => setStep(step + 1)} disabled={!canNext}>
            Continue
          </Button>
        ) : (
          <Button type="button" className="min-h-11 sm:min-h-0" onClick={submit} disabled={busy || !canNext}>
            {busy ? "Recording…" : "Record Payment"}
          </Button>
        )}
      </div>
    </div>
  );
}