"use client";

import { useState, useRef, useEffect } from "react";
import Link from "next/link";
import type { BmrRow } from "@/lib/repositories/bmr.repository";
import { Button } from "@/components/ui/button";
import { cn } from "@/utils/format";
import { RecordPaymentButton } from "./record-payment-button";
import { BmrRefundButton, type BmrRefundablePayment } from "./refund-button";

/* More-menu geometry: w-56 (224px) menu, mt-1 (4px) trigger gap and the
   smallest safe 8px gutter kept from the viewport edge while clamping. */
const POPOVER_WIDTH = 224;
const POPOVER_MARGIN = 4;
const POPOVER_GUTTER = 8;

export function BmrActions({
  bmr,
  canOperate,
  canDestruct,
  refundablePayments = [],
}: {
  bmr: BmrRow;
  /** Class A: record payment, early settlement and link plot are normal operations. */
  canOperate: boolean;
  /** Class B: refund and cancel BMR are destructive (ADMIN-only). */
  canDestruct: boolean;
  /** ADMIN-only: ACTIVE payments of this BMR with refundable ACTIVE allocations. */
  refundablePayments?: BmrRefundablePayment[];
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  /* Viewport-aware anchoring for the More menu (no portal — the codebase keeps
     menus in place). The default is the usual right-0 anchoring, which stays
     verbatim whenever it fits. On narrow viewports the action cluster wraps and
     the trigger can sit far enough left that right-0 would push the menu past
     the left edge (or the trigger near the right edge past the right edge), so
     while open the menu is clamped inside the viewport with an 8px gutter and
     flipped above the trigger when the space below is insufficient — the same
     rules the Trash row menu uses. */
  const [menuAnchor, setMenuAnchor] = useState<{
    left?: number;
    width?: number;
    top?: number;
  } | null>(null);

  useEffect(() => {
    if (!open) {
      /* Reset-on-close keeps the next open on the default right-0 anchoring;
         intentional sync-on-open state (same rule disabled for the dialog
         primitive's mount-on-open effect, components/ui/dialog.tsx). */
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setMenuAnchor(null);
      return;
    }
    const measure = () => {
      const trigger = ref.current?.getBoundingClientRect();
      if (!trigger) return;
      const vw = document.documentElement.clientWidth;
      const vh = window.innerHeight;
      const width = Math.min(POPOVER_WIDTH, vw - POPOVER_GUTTER * 2);
      const height = menuRef.current?.offsetHeight ?? 0;

      const fitsHorizontally =
        trigger.right - width >= POPOVER_GUTTER && trigger.right <= vw - POPOVER_GUTTER;
      const left = fitsHorizontally
        ? undefined
        : Math.min(
            Math.max(trigger.right - width, POPOVER_GUTTER),
            vw - POPOVER_GUTTER - width
          ) - trigger.left;

      const fitsBelow = trigger.bottom + POPOVER_MARGIN + height + POPOVER_GUTTER <= vh;
      let top: number | undefined;
      if (!fitsBelow) {
        const above = trigger.top - POPOVER_MARGIN - POPOVER_GUTTER;
        const below = vh - trigger.bottom - POPOVER_MARGIN - POPOVER_GUTTER;
        top =
          above >= height || above >= below
            ? trigger.top - POPOVER_MARGIN - height
            : Math.max(POPOVER_GUTTER, vh - POPOVER_GUTTER - height);
      }

      setMenuAnchor({
        left,
        top,
        width: left === undefined && top === undefined ? undefined : width,
      });
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [open]);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, []);

  const bmrActive = bmr.status === "ACTIVE";
  const canOperateNow = canOperate && bmrActive;
  const canDestructNow = canDestruct && bmrActive;
  const href = `/bmrs/${bmr.id}`;

  return (
    <div className="flex flex-wrap items-center gap-2">
      {canOperateNow ? (
        <>
          <RecordPaymentButton bmrId={bmr.id} />
          <Link href={`/financial/settlements/new?bmr=${bmr.id}`}>
            <Button size="sm" variant="ghost">
              Settlement
            </Button>
          </Link>
        </>
      ) : null}
      {canDestructNow ? <BmrRefundButton payments={refundablePayments} /> : null}
      <div className="relative" ref={ref}>
        <Button
          size="sm"
          variant="ghost"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
        >
          More
          <svg viewBox="0 0 20 20" fill="currentColor" className="h-3.5 w-3.5" aria-hidden>
            <path fillRule="evenodd" d="M5.23 7.21a.75.75 0 011.06.02L10 11.168l3.71-3.938a.75.75 0 111.08 1.04l-4.25 4.5a.75.75 0 01-1.08 0l-4.25-4.5a.75.75 0 01.02-1.06z" clipRule="evenodd" />
          </svg>
        </Button>
        <div
            aria-hidden={!open}
            data-open={open}
            ref={menuRef}
            className="popover absolute right-0 z-30 mt-1 w-56 overflow-hidden rounded-[7px] border border-edge bg-surface-raised py-1"
            style={{
              boxShadow: "var(--shadow-card)",
              ...(menuAnchor?.left !== undefined ? { left: menuAnchor.left, right: "auto" } : null),
              ...(menuAnchor?.width !== undefined ? { width: menuAnchor.width } : null),
              ...(menuAnchor?.top !== undefined ? { top: menuAnchor.top } : null),
            }}
          >
            <MenuItem href={`${href}?tab=properties`} onClick={() => setOpen(false)}>
              View properties
            </MenuItem>
            <MenuItem href={`${href}?tab=payments`} onClick={() => setOpen(false)}>
              View payments
            </MenuItem>
            {canOperateNow || canDestructNow ? (
              <div className="my-1 border-t border-edge-soft" />
            ) : null}
            {canOperateNow ? (
              <MenuItem href={`${href}/link-plot`} onClick={() => setOpen(false)}>
                Link plot
              </MenuItem>
            ) : null}
            {canDestructNow ? (
              <>
                <div className="my-1 border-t border-edge-soft" />
                <MenuItem href={`${href}/cancel`} onClick={() => setOpen(false)} danger>
                  Cancel BMR…
                </MenuItem>
              </>
            ) : null}
        </div>
      </div>
    </div>
  );
}

function MenuItem({
  href,
  children,
  onClick,
  danger,
}: {
  href: string;
  children: React.ReactNode;
  onClick: () => void;
  danger?: boolean;
}) {
  return (
    <Link
      href={href}
      onClick={onClick}
      className={cn(
        "block px-3 py-2 text-[13px] transition-colors",
        danger ? "text-brick hover:bg-brick-wash" : "text-foreground hover:bg-surface-muted"
      )}
    >
      {children}
    </Link>
  );
}
