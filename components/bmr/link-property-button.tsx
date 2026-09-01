"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/layout/icons";
import { LinkPropertyDialog } from "./link-property-dialog";

export function LinkPropertyButton({ bmrId }: { bmrId: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" variant="secondary" className="gap-1.5" onClick={() => setOpen(true)}>
        <Icon name="plus" className="h-3.5 w-3.5" />
        Link Property
      </Button>
      <LinkPropertyDialog bmrId={bmrId} open={open} onClose={() => setOpen(false)} />
    </>
  );
}