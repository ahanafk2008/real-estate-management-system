import { createClient } from "@/lib/supabase/server";
import type { Database } from "@/lib/supabase/types";
import { matchPattern, normalizePage, pageRange, throwOnError, type PageOptions, type PageResult } from "./common";

export type CustomerRow = Database["public"]["Tables"]["customers"]["Row"];
export type CustomerPhoneRow = Database["public"]["Tables"]["customer_phone_numbers"]["Row"];

export interface CustomerWithPhones extends CustomerRow {
  phones: CustomerPhoneRow[];
}

async function getPhonesForCustomers(
  supabase: Awaited<ReturnType<typeof createClient>>,
  customerIds: string[]
): Promise<Map<string, CustomerPhoneRow[]>> {
  if (customerIds.length === 0) return new Map();
  const { data, error } = await supabase
    .from("customer_phone_numbers")
    .select("*")
    .in("customer_id", customerIds)
    .order("is_primary", { ascending: false })
    .order("created_at");
  if (error) throwOnError(error);
  const map = new Map<string, CustomerPhoneRow[]>();
  for (const phone of data ?? []) {
    const existing = map.get(phone.customer_id) ?? [];
    existing.push(phone);
    map.set(phone.customer_id, existing);
  }
  return map;
}

export async function listCustomers(options: PageOptions = {}): Promise<PageResult<CustomerWithPhones>> {
  const { page, pageSize } = normalizePage(options);
  const { from, to } = pageRange(page, pageSize);
  const supabase = await createClient();
  const { data, count, error } = await supabase
    .from("customers")
    .select("*", { count: "exact" })
    .is("deleted_at", null)
    .order("full_name")
    .order("id")
    .range(from, to);
  if (error) throwOnError(error);
  const customers = data ?? [];
  const phoneMap = await getPhonesForCustomers(supabase, customers.map((c) => c.id));
  const rows: CustomerWithPhones[] = customers.map((c) => ({
    ...c,
    phones: phoneMap.get(c.id) ?? [],
  }));
  return { rows, total: count ?? 0, page, pageSize };
}

export async function getCustomer(id: string): Promise<CustomerWithPhones | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("customers").select("*").eq("id", id).maybeSingle();
  if (error) throwOnError(error);
  if (!data) return null;
  const { data: phones, error: phonesError } = await supabase
    .from("customer_phone_numbers")
    .select("*")
    .eq("customer_id", id)
    .order("is_primary", { ascending: false })
    .order("created_at");
  if (phonesError) throwOnError(phonesError);
  return { ...data, phones: phones ?? [] };
}

export async function getCustomersByIds(ids: string[]): Promise<CustomerWithPhones[]> {
  if (ids.length === 0) return [];
  const supabase = await createClient();
  const { data, error } = await supabase.from("customers").select("*").in("id", ids);
  if (error) throwOnError(error);
  const customers = data ?? [];
  const phoneMap = await getPhonesForCustomers(supabase, customers.map((c) => c.id));
  return customers.map((c) => ({ ...c, phones: phoneMap.get(c.id) ?? [] }));
}

export interface CreateCustomerParams {
  fullName: string;
  fatherName?: string | null;
  motherName?: string | null;
  dateOfBirth?: string | null;
  email?: string | null;
  nid?: string | null;
  address?: string | null;
  profession?: string | null;
  phones?: Array<{ phone_number: string; label?: string | null; is_primary?: boolean }>;
}

export async function createCustomer(params: CreateCustomerParams): Promise<string> {
  const supabase = await createClient();
  const { phones, ...customerParams } = params;
  const { data, error } = await supabase
    .from("customers")
    .insert({
      full_name: customerParams.fullName,
      father_name: customerParams.fatherName ?? null,
      mother_name: customerParams.motherName ?? null,
      date_of_birth: customerParams.dateOfBirth ?? null,
      email: customerParams.email ?? null,
      nid: customerParams.nid ?? null,
      address: customerParams.address ?? null,
      profession: customerParams.profession ?? null,
      phone: null,
      alternate_phone: null,
    })
    .select("id")
    .single();
  if (error) throwOnError(error);
  const customerId = data.id;

  if (phones && phones.length > 0) {
    const phoneInserts = phones.map((p, idx) => ({
      customer_id: customerId,
      phone_number: p.phone_number,
      label: p.label ?? (idx === 0 ? "Primary" : "Additional"),
      is_primary: p.is_primary ?? (idx === 0),
    }));
    const { error: phoneError } = await supabase.from("customer_phone_numbers").insert(phoneInserts);
    if (phoneError) throwOnError(phoneError);
  }

  return customerId;
}

export interface UpdateCustomerParams {
  fullName: string;
  fatherName?: string | null;
  motherName?: string | null;
  dateOfBirth?: string | null;
  email?: string | null;
  nid?: string | null;
  address?: string | null;
  profession?: string | null;
  phones?: Array<{ id?: string; phone_number: string; label?: string | null; is_primary?: boolean }>;
}

export async function updateCustomer(id: string, params: UpdateCustomerParams): Promise<void> {
  const supabase = await createClient();
  const { phones, ...customerParams } = params;
  const { error } = await supabase
    .from("customers")
    .update({
      full_name: customerParams.fullName,
      father_name: customerParams.fatherName ?? null,
      mother_name: customerParams.motherName ?? null,
      date_of_birth: customerParams.dateOfBirth ?? null,
      email: customerParams.email ?? null,
      nid: customerParams.nid ?? null,
      address: customerParams.address ?? null,
      profession: customerParams.profession ?? null,
    })
    .eq("id", id);
  if (error) throwOnError(error);

  if (phones !== undefined) {
    const { data: existingPhones, error: fetchError } = await supabase
      .from("customer_phone_numbers")
      .select("id")
      .eq("customer_id", id);
    if (fetchError) throwOnError(fetchError);
    const existingIds = new Set((existingPhones ?? []).map((p) => p.id));
    const incomingIds = new Set((phones ?? []).filter((p) => p.id).map((p) => p.id!));

    for (const existingId of existingIds) {
      if (!incomingIds.has(existingId)) {
        const { error: delError } = await supabase.from("customer_phone_numbers").delete().eq("id", existingId);
        if (delError) throwOnError(delError);
      }
    }

    for (const phone of phones ?? []) {
      if (phone.id && existingIds.has(phone.id)) {
        const { error: updError } = await supabase
          .from("customer_phone_numbers")
          .update({
            phone_number: phone.phone_number,
            label: phone.label ?? null,
            is_primary: phone.is_primary ?? false,
          })
          .eq("id", phone.id);
        if (updError) throwOnError(updError);
      } else {
        const { error: insError } = await supabase.from("customer_phone_numbers").insert({
          customer_id: id,
          phone_number: phone.phone_number,
          label: phone.label ?? "Additional",
          is_primary: phone.is_primary ?? false,
        });
        if (insError) throwOnError(insError);
      }
    }
  }
}

export async function customerHasActiveDependencies(id: string): Promise<boolean> {
  const supabase = await createClient();
  const { count, error } = await supabase
    .from("bmr_accounts")
    .select("id", { count: "exact", head: true })
    .eq("customer_id", id)
    .eq("status", "ACTIVE");
  if (error) throwOnError(error);
  return (count ?? 0) > 0;
}

export interface CustomerDependencyCounts {
  bmrAccounts: { active: number; total: number };
  ownershipHistory: { current: number; total: number };
  documents: { current: number; total: number };
  nominees: { current: number; total: number };
}

export async function getCustomerDependencyCounts(id: string): Promise<CustomerDependencyCounts> {
  const supabase = await createClient();
  const results = await Promise.all([
    supabase.from("bmr_accounts").select("id", { count: "exact", head: true }).eq("customer_id", id).eq("status", "ACTIVE"),
    supabase.from("bmr_accounts").select("id", { count: "exact", head: true }).eq("customer_id", id),
    supabase.from("ownership_history").select("id", { count: "exact", head: true }).eq("owner_customer_id", id).is("valid_to", null),
    supabase.from("ownership_history").select("id", { count: "exact", head: true }).eq("owner_customer_id", id),
    supabase.from("customer_documents").select("id", { count: "exact", head: true }).eq("customer_id", id).eq("is_current", true),
    supabase.from("customer_documents").select("id", { count: "exact", head: true }).eq("customer_id", id),
    supabase.from("nominees").select("id", { count: "exact", head: true }).eq("customer_id", id).is("deleted_at", null),
    supabase.from("nominees").select("id", { count: "exact", head: true }).eq("customer_id", id),
  ]);

  const [bmrActive, bmrTotal, ownershipCurrent, ownershipTotal, docsCurrent, docsTotal, nomineesCurrent, nomineesTotal] = results;

  if (bmrActive.error) throwOnError(bmrActive.error);
  if (bmrTotal.error) throwOnError(bmrTotal.error);
  if (ownershipCurrent.error) throwOnError(ownershipCurrent.error);
  if (ownershipTotal.error) throwOnError(ownershipTotal.error);
  if (docsCurrent.error) throwOnError(docsCurrent.error);
  if (docsTotal.error) throwOnError(docsTotal.error);
  if (nomineesCurrent.error) throwOnError(nomineesCurrent.error);
  if (nomineesTotal.error) throwOnError(nomineesTotal.error);

  return {
    bmrAccounts: { active: bmrActive.count ?? 0, total: bmrTotal.count ?? 0 },
    ownershipHistory: { current: ownershipCurrent.count ?? 0, total: ownershipTotal.count ?? 0 },
    documents: { current: docsCurrent.count ?? 0, total: docsTotal.count ?? 0 },
    nominees: { current: nomineesCurrent.count ?? 0, total: nomineesTotal.count ?? 0 },
  };
}

export async function searchCustomers(query: string, options: PageOptions = {}): Promise<PageResult<CustomerWithPhones>> {
  const { page, pageSize } = normalizePage(options);
  const { from, to } = pageRange(page, pageSize);
  const pattern = matchPattern(query);
  const supabase = await createClient();

  const { data: phoneMatches, error: phoneError } = await supabase
    .from("customer_phone_numbers")
    .select("customer_id")
    .ilike("phone_number", pattern);
  if (phoneError) throwOnError(phoneError);
  const phoneCustomerIds = [...new Set((phoneMatches ?? []).map((p) => p.customer_id))];

  let baseQuery = supabase
    .from("customers")
    .select("*", { count: "exact" })
    .is("deleted_at", null);

  if (phoneCustomerIds.length > 0) {
    baseQuery = baseQuery.or(`full_name.ilike.${pattern},nid.ilike.${pattern},id.in.(${phoneCustomerIds.join(",")})`);
  } else {
    baseQuery = baseQuery.or(`full_name.ilike.${pattern},nid.ilike.${pattern}`);
  }

  const { data, count, error } = await baseQuery
    .order("full_name")
    .order("id")
    .range(from, to);
  if (error) throwOnError(error);
  const customers = data ?? [];
  const phoneMap = await getPhonesForCustomers(supabase, customers.map((c) => c.id));
  const rows: CustomerWithPhones[] = customers.map((c) => ({
    ...c,
    phones: phoneMap.get(c.id) ?? [],
  }));
  return { rows, total: count ?? 0, page, pageSize };
}