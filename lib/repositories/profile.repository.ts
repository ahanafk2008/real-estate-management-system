import { createClient } from "@/lib/supabase/server";
import type { Database } from "@/lib/supabase/types";
import { throwOnError } from "./common";

export type ProfileRow = Pick<
  Database["public"]["Tables"]["profiles"]["Row"],
  "id" | "full_name" | "role"
>;

/**
 * Directory-safe profile access.
 *
 * Reads go through public.v_profile_directory (migration 00052), which exposes
 * ONLY id, full_name, role, is_active. The base profiles table is owner-only
 * (RLS: id = auth.uid()), so other users' sensitive columns (phone,
 * recovery_email, ...) are unreachable here by construction.
 */
export async function getProfilesByIds(ids: string[]): Promise<ProfileRow[]> {
  if (ids.length === 0) return [];
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("v_profile_directory")
    .select("id, full_name, role")
    .in("id", ids);
  if (error) throwOnError(error);
  return data ?? [];
}

export async function listActiveAdmins(): Promise<ProfileRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("v_profile_directory")
    .select("id, full_name, role")
    .eq("role", "ADMIN")
    .eq("is_active", true)
    .order("full_name");
  if (error) throwOnError(error);
  return data ?? [];
}

/**
 * The full visible directory (active + inactive members of the session's
 * company, plus the session's own profile). Reads go through the same
 * directory-safe view as getProfilesByIds: only id/full_name/role/is_active
 * are exposed — never PII or business data. Used to populate the "person"
 * filter on the company Activity feed.
 */
export async function listCompanyDirectory(): Promise<ProfileRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("v_profile_directory")
    .select("id, full_name, role")
    .order("full_name");
  if (error) throwOnError(error);
  return data ?? [];
}

/**
 * Active STAFF profiles — the promotion candidates surfaced to ADMINs on the
 * Settings surface. Same directory-safe access path as listActiveAdmins()
 * (public.v_profile_directory, migration 00052): only id/full_name/role are
 * readable, never PII or business data.
 */
export async function listPromotableStaff(): Promise<ProfileRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("v_profile_directory")
    .select("id, full_name, role")
    .eq("role", "STAFF")
    .eq("is_active", true)
    .order("full_name");
  if (error) throwOnError(error);
  return data ?? [];
}

/**
 * Promote a STAFF profile to ADMIN.
 *
 * The canonical write is the Postgres RPC public.promote_staff_to_admin
 * (migration 00065) — a SECURITY DEFINER function that performs all
 * authorization (active ADMIN actor, MFA enrollment, target validation,
 * self-promotion rejection), the single-column role transition, and the
 * transactional audit row. This repository deliberately performs NO direct
 * `profiles` update: the RPC is the only authorized write path for the
 * transition.
 */
export async function promoteStaffToAdmin(targetUserId: string): Promise<void> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("promote_staff_to_admin", {
    p_target_user_id: targetUserId,
  });
  if (error) throwOnError(error);
}

/**
 * Update ONLY the authenticated user's own profile name and phone.
 *
 * The row id must be resolved server-side from the session (never taken from
 * the client) so the caller can only ever touch their own profile. Persisting
 * is subject to the existing `profiles_update_self` RLS policy
 * (`using (id = auth.uid()) with check (id = auth.uid())`).
 */
export async function updateOwnProfile(params: {
  id: string;
  fullName: string;
  phone: string;
}): Promise<void> {
  const supabase = await createClient();
  const { error } = await supabase
    .from("profiles")
    .update({ full_name: params.fullName, phone: params.phone })
    .eq("id", params.id);
  if (error) throwOnError(error);
}