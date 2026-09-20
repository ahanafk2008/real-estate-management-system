import { requireAdmin } from "@/lib/server/auth";
import {
  AuthError,
  ConflictError,
  MfaRequiredError,
  NotAdminError,
  NotFoundError,
  UnknownError,
  ValidationError,
} from "@/lib/server/errors";
import { requireUuid } from "@/lib/server/validation";
import { promoteStaffToAdmin as promoteStaffToAdminRpc } from "@/lib/repositories/profile.repository";

/**
 * STAFF → ADMIN promotion (Batch 4Q).
 *
 * Authorization lives in the database (public.promote_staff_to_admin,
 * migration 00065) and the app-level ADMIN gate (requireAdmin(), the
 * established active-ADMIN + MFA-enrolled + session-MFA-verified mechanism).
 * This service only:
 *   - resolves the caller session via the existing requireAdmin() gate
 *     (identical to every other ADMIN operation — no parallel MFA system),
 *   - validates the target id shape,
 *   - invokes the canonical RPC through the repository,
 *   - normalizes the RPC's typed failures into the app's domain errors with
 *     safe, user-facing copy (never raw SQL/Postgres internals).
 *
 * No role value is accepted from the caller: the destination (ADMIN) is fixed
 * inside the database function.
 */
export interface PromotionOutcome {
  actorId: string;
  targetUserId: string;
}

export async function promoteStaffToAdmin(targetUserId: unknown): Promise<PromotionOutcome> {
  const session = await requireAdmin();
  const targetId = requireUuid(targetUserId, "Target user");

  try {
    await promoteStaffToAdminRpc(targetId);
  } catch (error) {
    throw mapPromotionError(error);
  }

  return { actorId: session.user.id, targetUserId: targetId };
}

/**
 * Map the promotion RPC's stable `promote_staff_to_admin: <reason>` messages
 * to domain errors. Anything unrecognized is collapsed to a generic
 * UnknownError so database internals never surface in the UI.
 */
function mapPromotionError(error: unknown): Error {
  const message = error instanceof Error ? error.message : "";
  if (!message.includes("promote_staff_to_admin:")) {
    return new UnknownError("Promotion failed due to an unexpected server error. Please try again.");
  }

  if (message.includes("no authenticated session")) {
    return new AuthError("You must be signed in.");
  }
  if (
    message.includes("does not have ADMIN role") ||
    message.includes("not an active staff member") ||
    message.includes("not an active ADMIN")
  ) {
    return new NotAdminError("Only an active ADMIN can promote users.");
  }
  if (message.includes("caller MFA is not enrolled")) {
    return new MfaRequiredError(
      "Two-factor authentication is required to promote users. Set up your authenticator app first."
    );
  }
  if (message.includes("self-promotion")) {
    return new ValidationError("You cannot promote your own account.");
  }
  if (message.includes("target user not found")) {
    return new NotFoundError("That user was not found.");
  }
  if (message.includes("target user is not active")) {
    return new ValidationError("That user's account is not active, so it cannot be promoted.");
  }
  if (message.includes("already an ADMIN")) {
    return new ConflictError("That user is already an ADMIN.");
  }
  if (message.includes("target user is not STAFF")) {
    return new ConflictError("Only STAFF accounts can be promoted to ADMIN.");
  }
  if (message.includes("target user MFA is not enrolled")) {
    return new ConflictError(
      "That user must set up two-factor authentication before they can be promoted to ADMIN."
    );
  }
  if (message.includes("concurrent role change")) {
    return new ConflictError(
      "That user's role just changed. Refresh the user list and try again if promotion is still needed."
    );
  }
  return new UnknownError("Promotion failed due to an unexpected server error. Please try again.");
}
