import { requireAdmin, requireStaff } from "@/lib/server/auth";
import {
  AuthError,
  ConflictError,
  NotActiveError,
  NotAdminError,
  UnknownError,
  ValidationError,
} from "@/lib/server/errors";
import { requireUuid } from "@/lib/server/validation";
import {
  createStaffInvitation as createStaffInvitationRpc,
  revokeStaffInvitation as revokeStaffInvitationRpc,
  acceptStaffInvitation as acceptStaffInvitationRpc,
  getStaffInvitationDetails as getStaffInvitationDetailsRpc,
  listCompanyInvitations as listCompanyInvitationsRpc,
  type InvitationDetails,
  type InvitationRow,
} from "@/lib/repositories/invitation.repository";

/**
 * Staff invitation service (Batch 4Z Phase 2).
 *
 * Follows the established pattern:
 *   Browser UI → Server Action → Service → Repository → Postgres RPC
 *
 * The service layer:
 *   - resolves the caller session via the existing auth gates
 *   - validates inputs
 *   - invokes the repository (which calls the Phase 1 RPCs)
 *   - normalizes RPC failures into domain errors
 *
 * The service NEVER supplies company_id, role, or invitation ownership —
 * those are derived from the caller's session by the database RPCs.
 */

export interface CreateInvitationOutcome {
  actorId: string;
  token: string;
}

/**
 * Generate a staff invitation. Requires ADMIN.
 * Returns the plaintext token (shown once to the ADMIN for sharing).
 */
export async function createInvitationForSession(): Promise<CreateInvitationOutcome> {
  const session = await requireAdmin();
  const actorId = session.user.id;

  let token: string;
  try {
    token = await createStaffInvitationRpc();
  } catch (error) {
    throw mapInvitationError(error, "create_staff_invitation");
  }

  return { actorId, token };
}

/**
 * Revoke a staff invitation. Requires ADMIN.
 */
export async function revokeInvitationForSession(invitationId: unknown): Promise<{ actorId: string }> {
  const session = await requireAdmin();
  const id = requireUuid(invitationId, "Invitation");

  try {
    await revokeStaffInvitationRpc(id);
  } catch (error) {
    throw mapInvitationError(error, "revoke_staff_invitation");
  }

  return { actorId: session.user.id };
}

/**
 * Accept a staff invitation. Requires authenticated session.
 * The caller must NOT already belong to a company.
 */
export async function acceptInvitationForSession(token: unknown): Promise<{ actorId: string; companyId: string }> {
  const session = await requireStaff();
  const actorId = session.user.id;

  if (typeof token !== "string" || token.length !== 64) {
    throw new ValidationError("Invalid invitation token.");
  }

  // Defense in depth: refuse if the session already has a company.
  // The database RPC also enforces this, but a clear error here is better UX.
  if (session.profile.company_id) {
    throw new ConflictError(
      "Your account already belongs to a company. You cannot accept an invitation to another company."
    );
  }

  let companyId: string;
  try {
    companyId = await acceptStaffInvitationRpc(token);
  } catch (error) {
    throw mapInvitationError(error, "accept_staff_invitation");
  }

  return { actorId, companyId };
}

/**
 * Get safe invitation details (callable by anyone, including anonymous).
 * Used by the invitation acceptance page to show status before auth.
 */
export async function getInvitationDetails(token: unknown): Promise<InvitationDetails> {
  if (typeof token !== "string" || token.length !== 64) {
    return { valid: false, reason: "invalid_token" };
  }

  try {
    return await getStaffInvitationDetailsRpc(token);
  } catch {
    return { valid: false, reason: "lookup_failed" };
  }
}

/**
 * List active invitations for the current ADMIN's company.
 */
export async function listInvitationsForSession(): Promise<{ invitations: InvitationRow[] }> {
  await requireAdmin();

  try {
    const invitations = await listCompanyInvitationsRpc();
    return { invitations };
  } catch {
    return { invitations: [] };
  }
}

/** Generic, non-disclosing copy for unrecognized backend failures. */
const INVITATION_FAILURE_COPY = "Operation failed due to an unexpected server error. Please try again.";

/**
 * Map invitation RPC error messages to domain errors.
 *
 * Only the RPCs in this module may drive the copy: the message must carry the
 * expected function prefix, everything inside each branch is matched against
 * known database phrases, and anything unrecognized (PostgREST codes, driver
 * text, transport faults) collapses into one generic message. Raw database
 * output is therefore never echoed back to a browser.
 */
function mapInvitationError(error: unknown, rpcName: string): Error {
  const message = error instanceof Error ? error.message : "";

  // Membership conflicts are raised with the same wording by the accept RPC
  // and by the service's local pre-check, and they are the one failure a
  // recipient can act on — so they are matched BEFORE the RPC-prefix gate,
  // which must not be allowed to swallow them into "unexpected error".
  if (message.includes("already belongs to a company") || message.includes("already has a company assigned")) {
    return new ConflictError(
      "Your account already belongs to a company. You cannot accept an invitation to another company."
    );
  }

  // The message must come from one of THIS module's RPCs (or the accept RPC
  // reached through another call site). Anything else is treated as opaque.
  if (!message.includes(`${rpcName}:`) && !message.includes("accept_staff_invitation:")) {
    return new UnknownError(INVITATION_FAILURE_COPY);
  }
  if (message.includes("no authenticated session")) {
    return new AuthError("You must be signed in.");
  }
  if (message.includes("not an active ADMIN") || message.includes("does not have ADMIN role")) {
    return new NotAdminError("Only an active ADMIN can create staff invitations.");
  }
  if (message.includes("MFA is not enrolled")) {
    return new AuthError("Two-factor authentication is required. Set up your authenticator app first.");
  }

  if (rpcName === "accept_staff_invitation") {
    if (message.includes("account is inactive")) {
      return new NotActiveError();
    }
    if (message.includes("profile not found")) {
      return new AuthError("Your account has no staff profile.");
    }
    // Single-use and revocation are checked before expiry: an invitation can be
    // both used and expired, and "already used" is the accurate fact then.
    if (message.includes("already been used") || message.includes("already used")) {
      return new ConflictError("This invitation has already been used.");
    }
    if (message.includes("consumed concurrently")) {
      return new ConflictError("This invitation has already been used.");
    }
    if (message.includes("has been revoked")) {
      return new ValidationError("This invitation has been revoked and can no longer be used.");
    }
    if (message.includes("has expired")) {
      return new ValidationError("This invitation has expired. Ask an administrator for a new one.");
    }
    if (message.includes("invitation token is required")) {
      return new ValidationError("Invalid invitation token.");
    }
    // "invalid invitation token" — the accept RPC's wording for unknowable tokens.
    return new ValidationError("Invalid invitation token.");
  }

  if (rpcName === "revoke_staff_invitation") {
    if (message.includes("invitation id is required")) {
      return new ValidationError("Invalid invitation.");
    }
    if (message.includes("does not belong to an active company")) {
      return new NotAdminError("Only an active ADMIN can revoke staff invitations.");
    }
    // Covers "invitation not found" and "permission denied for invitation
    // belonging to another company": neither fact is disclosed to the caller.
    return new ValidationError("That invitation was not found or does not belong to your company.");
  }

  // create_staff_invitation
  if (message.includes("does not belong to an active company")) {
    return new NotAdminError("Only an active ADMIN can create staff invitations.");
  }
  return new UnknownError(INVITATION_FAILURE_COPY);
}
