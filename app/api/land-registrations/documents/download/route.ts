import { NextResponse } from "next/server";
import { requireStaff } from "@/lib/server/auth";
import { createClient } from "@/lib/supabase/server";
import { getLandRegistration } from "@/lib/repositories/landRegistration.repository";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const id = searchParams.get("id");
  if (!id) {
    return NextResponse.json({ error: "Missing registration id" }, { status: 400 });
  }

  const { profile } = await requireStaff();

  const registration = await getLandRegistration(id);
  if (!registration || !registration.document_storage_key) {
    return NextResponse.json({ error: "Document not found" }, { status: 404 });
  }

  if (!registration.document_storage_key.startsWith(`${profile.id}/`)) {
    return NextResponse.json({ error: "Document not found" }, { status: 404 });
  }

  const supabase = await createClient();
  const { data, error } = await supabase.storage
    .from("land-registration-documents")
    .createSignedUrl(registration.document_storage_key, 60);
  if (error || !data?.signedUrl) {
    return NextResponse.json({ error: "Unable to access file" }, { status: 500 });
  }
  return NextResponse.redirect(data.signedUrl);
}
