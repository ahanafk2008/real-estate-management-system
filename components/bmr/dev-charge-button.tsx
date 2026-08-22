"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { DevChargeAddSheet } from "./dev-charge-add";

export function DevChargeAddButton({ bmrId }: { bmrId: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
        Add charge
      </Button>
      <DevChargeAddSheet bmrId={bmrId} open={open} onClose={() => setOpen(false)} />
    </>
  );
}