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
      <Button size="sm" variant="secondary" className="min-h-11 sm:min-h-0" onClick={() => setOpen(true)}>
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