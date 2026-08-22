"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { DocumentUploadSheet } from "@/components/document/upload";

const TYPES = [
  { value: "BOOKING_FORM", label: "Booking form" },
  { value: "TRANSFER", label: "Transfer" },
  { value: "RECEIPT", label: "Receipt" },
  { value: "REFUND_RECEIPT", label: "Refund receipt" },
  { value: "SUCCESSOR_CERTIFICATE", label: "Successor certificate" },
  { value: "OTHER", label: "Other" },
];

export function BmrDocumentButton({ bmrId }: { bmrId: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
        Add document
      </Button>
      <DocumentUploadSheet open={open} onClose={() => setOpen(false)} kind="bmr" entityId={bmrId} types={TYPES} />
    </>
  );
}