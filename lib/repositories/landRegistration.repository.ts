import { createClient } from "@/lib/supabase/server";
import type { Database } from "@/lib/supabase/types";
import { throwOnError } from "./common";

export type LandRegistrationRow = Database["public"]["Tables"]["land_registrations"]["Row"];
export type LandRegistrationPlotRow =
  Database["public"]["Tables"]["land_registration_plots"]["Row"];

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

export async function listLandRegistrationsByBmr(bmrId: string): Promise<LandRegistrationRow[]> {
  // Reverse lookup for the BMR detail page: all deeds recorded against one
  // BMR account (land_registrations.bmr_id -> bmr_accounts.id). Uses the same
  // authenticated server client as every other read, so the table's RLS
  // policies (staff select) remain authoritative — no service-role bypass.
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("land_registrations")
    .select("*")
    .eq("bmr_id", bmrId)
    .order("registration_date", { ascending: false })
    .order("created_at", { ascending: false });
  if (error) throwOnError(error);
  return data ?? [];
}

export async function getLandRegistrationPlots(
  registrationId: string
): Promise<LandRegistrationPlotRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("land_registration_plots")
    .select("*")
    .eq("land_registration_id", registrationId)
    .order("created_at");
  if (error) throwOnError(error);
  return data ?? [];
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

export interface CreateLandRegistrationPlotParams {
  bmrPropertyId: string;
  mouza: string;
  khatian: string;
  dagNumber: string;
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
  plots: CreateLandRegistrationPlotParams[];
}

export async function createLandRegistration(params: CreateLandRegistrationParams): Promise<string> {
  const supabase = await createClient();
  // The SECURITY DEFINER RPC (00055) is the authoritative write path: it
  // re-checks eligibility (BMR exists, owned by the caller, ACTIVE/COMPLETED,
  // v_bmr_ledger.remaining = 0) and writes the registration, its per-plot land
  // identifiers and the audit entry in ONE transaction.
  const { data, error } = await supabase.rpc("create_land_registration", {
    p_deed_number: params.deedNumber,
    p_registration_date: params.registrationDate,
    p_bmr_id: params.bmrId,
    p_purchaser_name: params.purchaserName,
    p_seller_name: params.sellerName,
    p_plot_size: params.plotSize,
    p_plot_size_unit: params.plotSizeUnit,
    p_notes: params.notes,
    p_plots: params.plots.map((p) => ({
      bmr_property_id: p.bmrPropertyId,
      mouza: p.mouza,
      khatian: p.khatian,
      dag_number: p.dagNumber,
    })),
    p_actor_id: params.registeredBy,
  });
  if (error) throwOnError(error);
  return data as string;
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
