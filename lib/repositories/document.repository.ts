import { createClient } from "@/lib/supabase/server";
import type { Database, DocumentTypeBmr, DocumentTypeCustomer } from "@/lib/supabase/types";
import { throwOnError } from "./common";

export type CustomerDocumentRow = Database["public"]["Tables"]["customer_documents"]["Row"];
export type BmrDocumentRow = Database["public"]["Tables"]["bmr_documents"]["Row"];
export type DocumentMimeType = "image/jpeg" | "image/png" | "application/pdf";

export interface InsertCustomerDocumentParams {
  customerId: string;
  documentType: DocumentTypeCustomer;
  storageKey: string;
  originalFilename: string;
  mimeType: DocumentMimeType;
  fileSizeBytes: number;
  uploadedBy: string;
}

export async function insertCustomerDocument(params: InsertCustomerDocumentParams): Promise<void> {
  const supabase = await createClient();
  const { error } = await supabase.from("customer_documents").insert({
    customer_id: params.customerId,
    document_type: params.documentType,
    storage_key: params.storageKey,
    original_filename: params.originalFilename,
    mime_type: params.mimeType,
    file_size_bytes: params.fileSizeBytes,
    uploaded_by: params.uploadedBy,
  });
  if (error) throwOnError(error);
}

export interface InsertBmrDocumentParams {
  bmrId: string;
  documentType: DocumentTypeBmr;
  storageKey: string;
  originalFilename: string;
  mimeType: DocumentMimeType;
  fileSizeBytes: number;
  uploadedBy: string;
}

export async function insertBmrDocument(params: InsertBmrDocumentParams): Promise<void> {
  const supabase = await createClient();
  const { error } = await supabase.from("bmr_documents").insert({
    bmr_id: params.bmrId,
    document_type: params.documentType,
    storage_key: params.storageKey,
    original_filename: params.originalFilename,
    mime_type: params.mimeType,
    file_size_bytes: params.fileSizeBytes,
    uploaded_by: params.uploadedBy,
  });
  if (error) throwOnError(error);
}

export async function listCustomerDocuments(customerId: string): Promise<CustomerDocumentRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("customer_documents")
    .select("*")
    .eq("customer_id", customerId)
    .eq("is_current", true)
    .is("deleted_at", null)
    .order("version", { ascending: false });
  if (error) throwOnError(error);
  return data ?? [];
}

export async function listBmrDocuments(bmrId: string): Promise<BmrDocumentRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("bmr_documents")
    .select("*")
    .eq("bmr_id", bmrId)
    .eq("is_current", true)
    .is("deleted_at", null)
    .order("version", { ascending: false });
  if (error) throwOnError(error);
  return data ?? [];
}

export async function getCustomerDocument(id: string): Promise<CustomerDocumentRow | null> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("customer_documents")
    .select("*")
    .eq("id", id)
    .is("deleted_at", null)
    .maybeSingle();
  if (error) throwOnError(error);
  return data;
}

export async function getBmrDocument(id: string): Promise<BmrDocumentRow | null> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("bmr_documents")
    .select("*")
    .eq("id", id)
    .is("deleted_at", null)
    .maybeSingle();
  if (error) throwOnError(error);
  return data;
}

export async function archiveCustomerDocument(id: string, actorId: string): Promise<CustomerDocumentRow> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("customer_documents")
    .update({ is_current: false, deleted_at: new Date().toISOString(), deleted_by: actorId })
    .eq("id", id)
    .is("deleted_at", null)
    .select("*")
    .single();
  if (error) throwOnError(error);
  return data;
}

export async function archiveBmrDocument(id: string, actorId: string): Promise<BmrDocumentRow> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("bmr_documents")
    .update({ is_current: false, deleted_at: new Date().toISOString(), deleted_by: actorId })
    .eq("id", id)
    .is("deleted_at", null)
    .select("*")
    .single();
  if (error) throwOnError(error);
  return data;
}
