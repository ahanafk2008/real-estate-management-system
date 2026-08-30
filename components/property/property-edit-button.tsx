"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { PropertyEditSheet } from "./property-edit";

export function PropertyEditButton({
  property,
  projectName,
}: {
  property: Parameters<typeof PropertyEditSheet>[0]["property"];
  projectName: string | null;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
        Edit
      </Button>
      <PropertyEditSheet
        property={property}
        plotNumber={property.plot_number}
        projectName={projectName}
        open={open}
        onClose={() => setOpen(false)}
      />
    </>
  );
}