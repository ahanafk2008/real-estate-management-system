"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { CenteredDialog } from "@/components/ui/dialog";
import { ActionError, Field } from "@/components/ui/input";

/**
 * ADMIN-only attach-later control for a land registration's deed (Policy B).
 *
 * STAFF may create a registration without a deed, so the ADMIN needs a way to
 * attach (or replace) the document afterwards. This reuses the existing
 * `/api/land-registrations/documents/upload` endpoint and service unchanged —
 * upload authorization, file-type/size validation, company scope and the
 * metadata write all stay exactly where they were. The parent only renders this
 * for ADMINs, and the server re-checks the role regardless.
 */

const ALLOWED_MIME = ["image/jpeg", "image/png", "application/pdf"];
const MAX_SIZE = 5 * 1024 * 1024;

export function AttachDeedButton({
  registrationId,
  hasDocument,
}: {
  registrationId: string;
  hasDocument: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function close() {
    if (busy) return;
    setOpen(false);
    setFile(null);
    setError(null);
  }

  function pickFile(f: File | null) {
    setError(null);
    if (!f) {
      setFile(null);
      return;
    }
    // Client-side pre-check mirrors the endpoint's rules for immediate
    // feedback; the route and the service remain the authoritative gate.
    if (!ALLOWED_MIME.includes(f.type)) {
      setError("Only JPG, PNG or PDF files are allowed.");
      return;
    }
    if (f.size <= 0) {
      setError("The uploaded file is empty.");
      return;
    }
    if (f.size > MAX_SIZE) {
      setError("File must be 5 MB or smaller.");
      return;
    }
    setFile(f);
  }

  async function submit() {
    if (!file) {
      setError("Choose a file to upload.");
      return;
    }
    setBusy(true);
    setError(null);
    const formData = new FormData();
    formData.set("registrationId", registrationId);
    formData.set("file", file);
    const response = await fetch("/api/land-registrations/documents/upload", {
      method: "POST",
      body: formData,
    });
    if (!response.ok) {
      const body = (await response.json().catch(() => null)) as { error?: string } | null;
      setBusy(false);
      setError(body?.error ?? "Upload failed.");
      return;
    }
    setBusy(false);
    setFile(null);
    setOpen(false);
    router.refresh();
  }

  return (
    <>
      <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
        {hasDocument ? "Replace deed" : "Attach deed"}
      </Button>
      <CenteredDialog
        open={open}
        onClose={close}
        title={hasDocument ? "Replace deed document" : "Attach deed document"}
        maxWidth="max-w-lg"
        footer={
          <>
            <Button type="button" variant="secondary" onClick={close} disabled={busy}>
              Cancel
            </Button>
            <Button type="button" onClick={submit} disabled={busy}>
              {busy ? "Uploading…" : hasDocument ? "Replace" : "Attach"}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          {hasDocument ? (
            <p className="text-[13px] text-muted">
              The current deed file stays on the registration record until the replacement upload succeeds.
            </p>
          ) : null}
          <Field label="Deed file *" hint="JPG, PNG or PDF, up to 5 MB">
            <input
              type="file"
              accept="image/jpeg,image/png,application/pdf"
              onChange={(e) => pickFile(e.target.files?.[0] ?? null)}
              className="block w-full text-sm text-muted file:mr-3 file:rounded-md file:border file:border-edge file:bg-surface file:px-3 file:py-2 file:text-sm file:font-medium file:text-foreground hover:file:bg-surface-muted"
            />
          </Field>
          <ActionError error={error} />
        </div>
      </CenteredDialog>
    </>
  );
}