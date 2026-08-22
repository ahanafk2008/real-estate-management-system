"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { BottomSheet } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Field, Select, ActionError } from "@/components/ui/input";

export function DocumentUploadSheet({
  open,
  onClose,
  kind,
  entityId,
  types,
}: {
  open: boolean;
  onClose: () => void;
  kind: "customer" | "bmr";
  entityId: string;
  types: { value: string; label: string }[];
}) {
  const router = useRouter();
  const [documentType, setDocumentType] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    if (!documentType) {
      setError("Choose a document type.");
      return;
    }
    if (!file) {
      setError("Choose a file to upload.");
      return;
    }
    setBusy(true);
    setError(null);
    const form = new FormData();
    form.set("id", entityId);
    form.set("documentType", documentType);
    form.set("file", file);
    const res = await fetch(`/api/documents/upload?kind=${kind}`, { method: "POST", body: form });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setBusy(false);
      setError((data as { error?: string }).error ?? "Upload failed.");
      return;
    }
    setBusy(false);
    setDocumentType("");
    setFile(null);
    onClose();
    router.refresh();
  }

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title="Add document"
      footer={
        <>
          <Button type="button" variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="button" onClick={submit} disabled={busy}>
            {busy ? "Uploading…" : "Upload"}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Document type *">
          <Select value={documentType} onChange={(e) => setDocumentType(e.target.value)}>
            <option value="">Select…</option>
            {types.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="File *">
          <input
            type="file"
            accept="image/jpeg,image/png,application/pdf"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            className="block w-full text-sm text-muted file:mr-3 file:rounded-md file:border file:border-edge file:bg-surface file:px-3 file:py-2 file:text-sm file:font-medium file:text-foreground hover:file:bg-surface-muted"
          />
        </Field>
        <ActionError error={error} />
      </div>
    </BottomSheet>
  );
}