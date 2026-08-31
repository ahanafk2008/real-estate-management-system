"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/layout/icons";
import { RecordPaymentSheet } from "./record-payment-sheet";

export function RecordPaymentButton({ bmrId }: { bmrId: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" variant="primary" className="gap-1.5" onClick={() => setOpen(true)}>
        <Icon name="plus" className="h-3.5 w-3.5" />
        Record Payment
      </Button>
      <RecordPaymentSheet open={open} onClose={() => setOpen(false)} bmrId={bmrId} />
    </>
  );
}