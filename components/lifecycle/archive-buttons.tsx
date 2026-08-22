"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { customerArchiveAction } from "@/app/actions/customer";
import { documentArchiveAction } from "@/app/actions/document";
import { projectArchiveAction } from "@/app/actions/project";
import { propertyArchiveAction } from "@/app/actions/property";
import type { ActionResult } from "@/lib/server/errors";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { ActionError } from "@/components/ui/input";

function ArchiveButton({
  label = "Archive",
  title,
  body,
  onArchive,
}: {
  label?: string;
  title: string;
  body: string;
  onArchive: () => Promise<ActionResult<unknown>>;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setBusy(true);
    setError(null);
    const result = await onArchive();
    if (!result.ok) {
      setBusy(false);
      setError(result.error.message);
      return;
    }
    setOpen(false);
    setBusy(false);
    router.refresh();
  }

  return (
    <>
      <Button size="sm" variant="danger" onClick={() => setOpen(true)}>
        {label}
      </Button>
      <ConfirmDialog
        open={open}
        onClose={() => {
          setOpen(false);
          setError(null);
        }}
        onConfirm={submit}
        title={title}
        confirmLabel={label}
        danger
        busy={busy}
      >
        <p>{body}</p>
        <ActionError error={error} />
      </ConfirmDialog>
    </>
  );
}

export function CustomerArchiveButton({ customerId }: { customerId: string }) {
  return (
    <ArchiveButton
      title="Archive this customer?"
      body="The customer will leave active lists, while existing historical records remain intact."
      onArchive={() => customerArchiveAction({ customerId })}
    />
  );
}

export function PropertyArchiveButton({ propertyId }: { propertyId: string }) {
  return (
    <ArchiveButton
      title="Archive this property?"
      body="Only available properties with no BMR history can be archived."
      onArchive={() => propertyArchiveAction({ propertyId })}
    />
  );
}

export function ProjectArchiveButton({ projectId }: { projectId: string }) {
  return (
    <ArchiveButton
      title="Archive this project?"
      body="The project will leave active project selection. Existing properties and BMRs remain intact."
      onArchive={() => projectArchiveAction({ projectId })}
    />
  );
}

export function DocumentArchiveButton({
  kind,
  documentId,
}: {
  kind: "customer" | "bmr";
  documentId: string;
}) {
  return (
    <ArchiveButton
      label="Archive"
      title="Archive this document?"
      body="The document will leave current document lists. The stored file and version history remain intact."
      onArchive={() => documentArchiveAction({ kind, documentId })}
    />
  );
}
