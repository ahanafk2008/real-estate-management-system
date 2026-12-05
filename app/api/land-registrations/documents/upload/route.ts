import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { requireCompanyMember } from "@/lib/server/auth";
import { AuthError, MfaRequiredError, NotActiveError, NotAdminError, NotCompanyMemberError, NotFoundError } from "@/lib/server/errors";
import { createClient } from "@/lib/supabase/server";
import { attachDocument } from "@/lib/services/landRegistration.service";
import { getLandRegistration } from "@/lib/repositories/landRegistration.repository";
import { isUuid } from "@/lib/server/validation";

export const runtime = "nodejs";

const ALLOWED_MIME = new Set(["image/jpeg", "image/png", "application/pdf"]);
const MAX_SIZE = 5 * 1024 * 1024;

export async function POST(request: Request) {
  // Part 2.8: STAFF may perform only the first attachment
  // (document_storage_key IS NULL); STAFF must not replace or detach a
  // deed. ADMIN behavior remains governed by existing company and parent
  // authorization. requireCompanyMember() enforces authenticated + active
  // + MFA + company membership; RLS-scoped parent reachability below plus
  // the database guard (00080) enforce the company and first-attach rules.
  // No client-supplied company id is trusted.
  let sessionRole: string | null = null;
  try {
    const session = await requireCompanyMember();
    sessionRole = session.profile.role;
  } catch (error) {
    if (error instanceof NotCompanyMemberError || error instanceof NotActiveError) {
      return NextResponse.json({ error: error.message }, { status: 403 });
    }
    if (error instanceof AuthError || error instanceof MfaRequiredError) {
      return NextResponse.json({ error: error.message }, { status: 401 });
    }
    throw error;
  }

  const formData = await request.formData();
  const registrationId = formData.get("registrationId");
  const file = formData.get("file");

  if (typeof registrationId !== "string" || !registrationId) {
    return NextResponse.json({ error: "Missing registration id" }, { status: 400 });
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
  const storageKey = `${registrationId}/${randomUUID()}.${ext}`;

  // Validate the parent through the caller's RLS-scoped client BEFORE any
  // Storage write. A missing or out-of-company registration yields a
  // non-enumerating 404 with no Storage object. STAFF replacements are
  // rejected here too (before Storage) when the row already has a deed;
  // the service + the 00080 database guard re-enforce the same rule for
  // the metadata write and for direct authenticated updates.
  if (!isUuid(registrationId)) {
    return NextResponse.json({ error: "Document not found." }, { status: 404 });
  }
  try {
    const parent = await getLandRegistration(registrationId);
    if (!parent) {
      return NextResponse.json({ error: "Document not found." }, { status: 404 });
    }
    if (sessionRole !== "ADMIN" && parent.document_storage_key !== null) {
      return NextResponse.json(
        { error: "Deed document changes other than the first attach (NULL -> attached) are reserved for ADMIN." },
        { status: 403 }
      );
    }
  } catch (error) {
    if (error instanceof NotAdminError) {
      return NextResponse.json({ error: error.message }, { status: 403 });
    }
    return NextResponse.json({ error: "Document not found." }, { status: 404 });
  }

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  }
  const prefixedKey = `${user.id}/${storageKey}`;
  const { error: uploadError } = await supabase.storage
    .from("land-registration-documents")
    .upload(prefixedKey, file, {
      contentType: file.type,
      cacheControl: "3600",
      upsert: false,
    });
  if (uploadError) {
    return NextResponse.json({ error: `Upload failed: ${uploadError.message}` }, { status: 500 });
  }

  try {
    await attachDocument({
      registrationId,
      storageKey: prefixedKey,
      fileName: file.name,
      fileSize: file.size,
      mimeType: file.type,
    });
  } catch (error) {
    // The Storage object was uploaded but the metadata write failed. Remove
    // the exact object created by this request (best effort) so no orphaned
    // file is left behind. Cleanup failures must not mask the original
    // metadata error, so the same failure response is still returned.
    try {
      await supabase.storage.from("land-registration-documents").remove([prefixedKey]);
    } catch {
      // Best-effort only; the original error below is what the user sees.
    }
    if (error instanceof NotFoundError) {
      // Parent failed the authorization gate inside the service (second
      // defense layer behind the pre-upload check above). The Storage
      // object was already removed; report a non-enumerating 404.
      return NextResponse.json({ error: "Document not found." }, { status: 404 });
    }
    if (error instanceof NotAdminError) {
      // STAFF replacement/detach rejected by the service first-attach
      // gate (the 00080 database guard enforces the same rule for direct
      // authenticated updates). The Storage object was already removed.
      return NextResponse.json({ error: error.message }, { status: 403 });
    }
    const message = error instanceof Error ? error.message : "Failed to save document metadata.";
    return NextResponse.json({ error: message }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}
