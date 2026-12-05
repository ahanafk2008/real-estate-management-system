"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { DocumentUploadSheet } from "@/components/document/upload";

const TYPES = [
  { value: "NID_FRONT", label: "NID front" },
  { value: "NID_BACK", label: "NID back" },
  { value: "PHOTO", label: "Photo" },
  { value: "NOMINEE", label: "Nominee" },
  { value: "SUCCESSOR_CERTIFICATE", label: "Successor certificate" },
  { value: "OTHER", label: "Other" },
];

export function CustomerDocumentButton({ customerId }: { customerId: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" variant="secondary" className="min-h-11 sm:min-h-0" onClick={() => setOpen(true)}>
        Add document
      </Button>
      <DocumentUploadSheet
        open={open}
        onClose={() => setOpen(false)}
        kind="customer"
        entityId={customerId}
        types={TYPES}
      />
    </>
  );
}