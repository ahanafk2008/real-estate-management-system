import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { requireAdmin } from "@/lib/server/auth";
import { createClient } from "@/lib/supabase/server";
import { attachBmrDocument, attachCustomerDocument } from "@/lib/services/document.service";
import type { DocumentMimeType } from "@/lib/repositories/document.repository";

export const runtime = "nodejs";

const ALLOWED_MIME = new Set(["image/jpeg", "image/png", "application/pdf"]);
const MAX_SIZE = 5 * 1024 * 1024;

export async function POST(request: Request) {
  await requireAdmin();

  const { searchParams } = new URL(request.url);
  const kind = searchParams.get("kind");
  if (kind !== "customer" && kind !== "bmr") {
    return NextResponse.json({ error: "Invalid document kind" }, { status: 400 });
  }

  const formData = await request.formData();
  const id = formData.get("id");
  const documentType = formData.get("documentType");
  const file = formData.get("file");

  if (typeof id !== "string" || !id) {
    return NextResponse.json({ error: "Missing record id" }, { status: 400 });
  }
  if (typeof documentType !== "string" || !documentType) {
    return NextResponse.json({ error: "Missing document type" }, { status: 400 });
  }
  if (!(file instanceof File)) {
    return NextResponse.json({ error: "Missing document file" }, { status: 400 });
  }
  if (!ALLOWED_MIME.has(file.type)) {
    return NextResponse.json({ error: "Only JPG, PNG or PDF files are allowed." }, { status: 400 });
  }
  if (file.size <= 0) {
    return NextResponse.json({ error: "The uploaded file is empty." }, { status: 400 });
  }
  if (file.size > MAX_SIZE) {
    return NextResponse.json({ error: "File must be 5 MB or smaller." }, { status: 400 });
  }

  const ext = file.type === "application/pdf" ? "pdf" : file.type === "image/png" ? "png" : "jpg";
  const storageKey = `${id}/${randomUUID()}.${ext}`;
  const bucket = kind === "customer" ? "customer-documents" : "bmr-documents";

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  }
  // Per-user prefix so storage RLS scopes files to the authenticated user.
  const prefixedKey = `${user.id}/${storageKey}`;
  const { error: uploadError } = await supabase.storage.from(bucket).upload(prefixedKey, file, {
    contentType: file.type,
    cacheControl: "3600",
    upsert: false,
  });
  if (uploadError) {
    return NextResponse.json({ error: `Upload failed: ${uploadError.message}` }, { status: 500 });
  }

  try {
    const input = { entityId: id, documentType, storageKey: prefixedKey, fileName: file.name, fileSize: file.size, mimeType: file.type as DocumentMimeType };
    if (kind === "customer") await attachCustomerDocument(input);
    else await attachBmrDocument(input);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to save document metadata.";
    return NextResponse.json({ error: message }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}