"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { PropertyEditSheet } from "./property-edit";

export function PropertyEditButton({
  property,
}: {
  property: Parameters<typeof PropertyEditSheet>[0]["property"];
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
        Edit
      </Button>
      <PropertyEditSheet property={property} open={open} onClose={() => setOpen(false)} />
    </>
  );
}