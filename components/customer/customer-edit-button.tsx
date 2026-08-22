"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { CustomerEditSheet } from "./customer-edit";

export function CustomerEditButton({
  customer,
}: {
  customer: Parameters<typeof CustomerEditSheet>[0]["customer"];
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
        Edit
      </Button>
      <CustomerEditSheet customer={customer} open={open} onClose={() => setOpen(false)} />
    </>
  );
}