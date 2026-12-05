import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { requireCompanyMember } from "@/lib/server/auth";
import { AuthError, MfaRequiredError, NotActiveError, NotCompanyMemberError, NotFoundError, ValidationError } from "@/lib/server/errors";
import { createClient } from "@/lib/supabase/server";
import { attachBmrDocument, attachCustomerDocument } from "@/lib/services/document.service";
import { getBmr } from "@/lib/repositories/bmr.repository";
import { getCustomer } from "@/lib/repositories/customer.repository";
import { isUuid } from "@/lib/server/validation";
import type { DocumentMimeType } from "@/lib/repositories/document.repository";

export const runtime = "nodejs";

const ALLOWED_MIME = new Set(["image/jpeg", "image/png", "application/pdf"]);
const MAX_SIZE = 5 * 1024 * 1024;

export async function POST(request: Request) {
  // Part 2.8: STAFF and ADMIN may upload when authorized for the parent
  // record and company. requireCompanyMember() enforces authenticated +
  // active + MFA + company membership; parent reachability below plus
  // database RLS enforce the company boundary. No client-supplied company
  // id is trusted.
  try {
    await requireCompanyMember();
  } catch (error) {
    if (error instanceof NotCompanyMemberError || error instanceof NotActiveError) {
      return NextResponse.json({ error: error.message }, { status: 403 });
    }
    if (error instanceof AuthError || error instanceof MfaRequiredError) {
      return NextResponse.json({ error: error.message }, { status: 401 });
    }
    throw error;
  }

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

  // Part 2.7 Stage 1: validate the parent through the caller's
  // RLS-scoped client BEFORE any Storage write. A missing, out-of-company,
  // soft-deleted customer or cancelled BMR yields a non-enumerating 404, and
  // no Storage object is created for it. Malformed ids are also 404 (not
  // 400) so id probing learns nothing. No client-supplied company id is
  // trusted — reachability comes from RLS alone. COMPLETED BMRs stay
  // eligible; only CANCELLED rejects.
  if (!isUuid(id)) {
    return NextResponse.json({ error: "Document not found." }, { status: 404 });
  }
  try {
    if (kind === "customer") {
      const parent = await getCustomer(id);
      if (!parent || parent.deleted_at !== null) {
        return NextResponse.json({ error: "Document not found." }, { status: 404 });
      }
    } else {
      const parent = await getBmr(id);
      if (!parent || parent.status === "CANCELLED") {
        return NextResponse.json({ error: "Document not found." }, { status: 404 });
      }
    }
  } catch {
    return NextResponse.json({ error: "Document not found." }, { status: 404 });
  }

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
    // The Storage object was uploaded but the metadata write failed. Remove
    // the exact object created by this request (best effort) so no orphaned
    // file is left behind. Cleanup failures must not mask the original
    // metadata error, so the same failure response is still returned.
    try {
      await supabase.storage.from(bucket).remove([prefixedKey]);
    } catch {
      // Best-effort only; the original error below is what the user sees.
    }
    if (error instanceof NotFoundError) {
      // Parent failed the lifecycle/authorization gate inside the service
      // (second defense layer behind the pre-upload check above). The
      // Storage object was already removed; report a non-enumerating 404.
      return NextResponse.json({ error: "Document not found." }, { status: 404 });
    }
    if (error instanceof ValidationError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    const message = error instanceof Error ? error.message : "Failed to save document metadata.";
    return NextResponse.json({ error: message }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}