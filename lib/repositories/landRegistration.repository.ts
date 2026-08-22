import { createClient } from "@/lib/supabase/server";
import type { Database } from "@/lib/supabase/types";
import { throwOnError } from "./common";

export type LandRegistrationRow = Database["public"]["Tables"]["land_registrations"]["Row"];

export async function getLandRegistration(id: string): Promise<LandRegistrationRow | null> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("land_registrations")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (error) throwOnError(error);
  return data;
}

export interface ListLandRegistrationsOptions {
  page?: number;
  pageSize?: number;
}

export interface ListLandRegistrationsResult {
  rows: LandRegistrationRow[];
  total: number;
}

export async function listLandRegistrations(
  options: ListLandRegistrationsOptions = {}
): Promise<ListLandRegistrationsResult> {
  const supabase = await createClient();
  const page = Math.max(1, Math.floor(options.page ?? 1));
  const pageSize = Math.min(200, Math.max(1, Math.floor(options.pageSize ?? 50)));
  const from = (page - 1) * pageSize;
  const to = page * pageSize - 1;

  const { data, count, error } = await supabase
    .from("land_registrations")
    .select("*", { count: "exact" })
    .order("registration_date", { ascending: false })
    .order("created_at", { ascending: false })
    .range(from, to);
  if (error) throwOnError(error);
  return { rows: data ?? [], total: count ?? 0 };
}

export interface CreateLandRegistrationParams {
  deedNumber: string;
  registrationDate: string;
  bmrId: string;
  purchaserName: string;
  sellerName: string;
  plotSize: number;
  plotSizeUnit: string;
  notes: string | null;
  registeredBy: string;
}

export async function createLandRegistration(params: CreateLandRegistrationParams): Promise<string> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("land_registrations")
    .insert({
      deed_number: params.deedNumber,
      registration_date: params.registrationDate,
      bmr_id: params.bmrId,
      purchaser_name: params.purchaserName,
      seller_name: params.sellerName,
      plot_size: params.plotSize,
      plot_size_unit: params.plotSizeUnit,
      notes: params.notes,
      registered_by: params.registeredBy,
    })
    .select("id")
    .single();
  if (error) throwOnError(error);
  return data.id;
}

export interface AttachDocumentParams {
  registrationId: string;
  storageKey: string;
  fileName: string;
  fileSize: number;
  mimeType: string;
}

export async function attachLandRegistrationDocument(params: AttachDocumentParams): Promise<void> {
  const supabase = await createClient();
  const { error } = await supabase
    .from("land_registrations")
    .update({
      document_storage_key: params.storageKey,
      document_file_name: params.fileName,
      document_file_size: params.fileSize,
      document_mime_type: params.mimeType,
    })
    .eq("id", params.registrationId);
  if (error) throwOnError(error);
}
