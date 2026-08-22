import { NextResponse } from "next/server";
import { requireStaff } from "@/lib/server/auth";
import { createClient } from "@/lib/supabase/server";
import { getBmrDocument, getCustomerDocument } from "@/lib/repositories/document.repository";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const kind = searchParams.get("type");
  const id = searchParams.get("id");
  if (kind !== "customer" && kind !== "bmr") {
    return NextResponse.json({ error: "Invalid document type" }, { status: 400 });
  }
  if (!id) {
    return NextResponse.json({ error: "Missing document id" }, { status: 400 });
  }

  const { profile } = await requireStaff();
  void profile;

  const doc = kind === "customer" ? await getCustomerDocument(id) : await getBmrDocument(id);
  if (!doc) {
    return NextResponse.json({ error: "Document not found" }, { status: 404 });
  }

  const bucket = kind === "customer" ? "customer-documents" : "bmr-documents";
  const supabase = await createClient();
  const { data, error } = await supabase.storage.from(bucket).createSignedUrl(doc.storage_key, 60);
  if (error || !data?.signedUrl) {
    return NextResponse.json({ error: "Unable to access file" }, { status: 500 });
  }
  return NextResponse.redirect(data.signedUrl);
}