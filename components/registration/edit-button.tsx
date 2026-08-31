"use client";

import { useState } from "react";
import { RegistrationChargeEditSheet, type RegistrationChargeEditTarget } from "./edit-sheet";

export function RegistrationChargeEditButton({ charge }: { charge: RegistrationChargeEditTarget }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="rounded px-2 py-1 text-[12px] font-medium text-foreground hover:bg-surface-muted"
      >
        Edit
      </button>
      <RegistrationChargeEditSheet
        key={`${charge.id}:${open ? "open" : "closed"}`}
        charge={charge}
        open={open}
        onClose={() => setOpen(false)}
      />
    </>
  );
}