"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { RegistrationChargeAddSheet } from "./add-sheet";

export function RegistrationChargeAddButton({ bmrId }: { bmrId: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
        Add charge
      </Button>
      <RegistrationChargeAddSheet bmrId={bmrId} open={open} onClose={() => setOpen(false)} />
    </>
  );
}