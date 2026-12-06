import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { MFA_RECOVERY_COOKIE_NAME, verifyRecoveryGrantValue } from "@/lib/server/mfa-grant";
import { safeNextPath } from "@/lib/server/mfa";
import MfaEnrollForm from "./MfaEnrollForm";

export const dynamic = "force-dynamic";

/**
 * TOTP enrollment: QR code + manual secret, first-code verification, then a
 * one-time display of the recovery codes. ADMIN accounts are routed here by
 * proxy.ts until enrollment completes; STAFF may enroll voluntarily.
 */
export default async function MfaEnrollPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const { next } = await searchParams;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("role, is_active, mfa_enrolled_at")
    .eq("id", user.id)
    .maybeSingle();
  if (profileError) {
    // A database failure must never look like "deactivated"/"no profile".
    console.error(
      JSON.stringify({ level: "error", action: "mfa-enroll:profile-query", code: profileError.code, message: profileError.message })
    );
    redirect("/login?error=server-error");
  }
  if (!profile || !profile.is_active) redirect("/login?error=deactivated");

  // The ACTUAL GoTrue factor state is the source of truth — the marker alone
  // is not. A stale marker (verified factor removed/lost mid-flow) must let
  // the user re-enroll here instead of being bounced straight back out (the
  // proxy would re-route them to the challenge page → infinite loop).
  const { data: factors, error: factorsError } = await supabase.auth.mfa.listFactors();
  if (factorsError) {
    console.error(
      JSON.stringify({ level: "error", action: "mfa-enroll:list-factors", message: factorsError.message })
    );
    redirect("/login?error=server-error");
  }
  const hasVerifiedFactor = (factors?.totp ?? []).some((candidate) => candidate.status === "verified");

  if (profile.mfa_enrolled_at && hasVerifiedFactor) {
    // Genuinely enrolled (marker AND a verified factor): continue when the
    // session is already verified (aal2 or a valid recovery grant), otherwise
    // go to the challenge. `next` is preserved on both paths.
    let assuranceLevel: string | null = null;
    let grantValid = false;
    try {
      const { data: assurance } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
      assuranceLevel = assurance?.currentLevel ?? null;
      const grant = (await cookies()).get(MFA_RECOVERY_COOKIE_NAME)?.value;
      grantValid = (await verifyRecoveryGrantValue(grant, user.id)).valid;
    } catch (err) {
      console.error(
        JSON.stringify({ level: "error", action: "mfa-enroll:assurance-check-failed", message: String(err) })
      );
      // Fail safe: treat as not satisfied, redirect to challenge
    }
    if (assuranceLevel === "aal2" || grantValid) {
      redirect(safeNextPath(next));
    }
    redirect(`/auth/mfa-challenge?next=${encodeURIComponent(safeNextPath(next))}`);
  }

  const isAdmin = profile.role === "ADMIN";

  return (
    <main className="flex min-h-screen items-center justify-center px-4 py-12">
      <div className="w-full max-w-md">
        <h1 className="mb-2 text-2xl font-semibold text-foreground">
          Set up two-factor authentication
        </h1>
        <p className="mb-4 text-sm text-muted">
          Use an authenticator app (TOTP) as your second sign-in factor.
        </p>
        {isAdmin ? (
          <p
            role="note"
            className="mb-4 rounded-md border border-edge bg-surface px-3 py-2 text-sm text-danger"
          >
            ADMIN accounts must enable two-factor authentication before they can
            continue using the application.
          </p>
        ) : null}
        <MfaEnrollForm
          next={safeNextPath(next)}
          // Enrollment is mandatory for ADMIN accounts, and for any account
          // carrying a stale enrollment marker (the marker still gates the app
          // in requireStaff(); the user must complete re-enrollment to clear
          // the gate).
          mandatory={isAdmin || !!profile.mfa_enrolled_at}
        />
      </div>
    </main>
  );
}
