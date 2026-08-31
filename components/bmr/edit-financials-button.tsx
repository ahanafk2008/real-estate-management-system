"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import type { LedgerRow } from "@/lib/repositories/ledger.repository";
import type { BmrRow } from "@/lib/repositories/bmr.repository";
import { EditFinancialsSheet } from "./edit-financials-sheet";

export function EditFinancialsButton({
  ledger,
  bmr,
}: {
  ledger: LedgerRow;
  bmr: BmrRow;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
        Edit Financials
      </Button>
      <EditFinancialsSheet
        open={open}
        onClose={() => setOpen(false)}
        ledger={ledger}
        bmr={bmr}
      />
    </>
  );
}