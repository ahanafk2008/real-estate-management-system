import { createClient } from "@/lib/supabase/server";
import { throwOnError } from "./common";

/**
 * Staff invitation repository (Batch 4Z Phase 2).
 *
 * Every write goes through the Phase 1 SECURITY DEFINER RPCs — this
 * repository never writes to company_invitations directly. The RPCs enforce:
 *   - ADMIN-only creation/revocation (caller session, not a parameter)
 *   - company derived from the caller (not a parameter)
 *   - STAFF role hard-coded (not a parameter)
 *   - CSPRNG token generation + SHA-256 hashing
 *   - expiry, single-use, revocation semantics
 */

/**
 * Create a staff invitation. Returns the plaintext token (shown once).
 * The RPC stores only the SHA-256 hash.
 */
export async function createStaffInvitation(): Promise<string> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("create_staff_invitation");
  if (error) throwOnError(error);
  return data as string;
}

/**
 * Revoke a staff invitation by its id.
 */
export async function revokeStaffInvitation(invitationId: string): Promise<void> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("revoke_staff_invitation", {
    p_invitation_id: invitationId,
  });
  if (error) throwOnError(error);
}

/**
 * Accept a staff invitation using the plaintext token.
 * Returns the company_id the user was provisioned into.
 */
export async function acceptStaffInvitation(token: string): Promise<string> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("accept_staff_invitation", {
    p_token: token,
  });
  if (error) throwOnError(error);
  return data as string;
}

/**
 * Safe preview of an invitation (callable anonymously).
 * Returns JSONB with: valid, company_name, expires_at, or reason.
 */
export interface InvitationDetails {
  valid: boolean;
  company_name?: string;
  expires_at?: string;
  reason?: string;
}

export async function getStaffInvitationDetails(token: string): Promise<InvitationDetails> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("get_staff_invitation_details", {
    p_token: token,
  });
  if (error) throwOnError(error);
  return data as unknown as InvitationDetails;
}

/**
 * List active (non-revoked, non-used) invitations for the current ADMIN's company.
 * Uses the v_company_invitations view which is ADMIN-only via RLS.
 */
export interface InvitationRow {
  id: string;
  created_at: string;
  expires_at: string;
  used_at: string | null;
  revoked_at: string | null;
}

export async function listCompanyInvitations(): Promise<InvitationRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("v_company_invitations" as never)
    .select("id, created_at, expires_at, used_at, revoked_at")
    .is("used_at" as never, null)
    .is("revoked_at" as never, null)
    .order("created_at" as never, { ascending: false });
  if (error) throwOnError(error);
  return (data ?? []) as unknown as InvitationRow[];
}
