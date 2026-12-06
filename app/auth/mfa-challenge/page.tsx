import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { MFA_RECOVERY_COOKIE_NAME, verifyRecoveryGrantValue } from "@/lib/server/mfa-grant";
import { safeNextPath } from "@/lib/server/mfa";
import { signOutAction } from "@/app/actions/auth";
import MfaChallengeForm from "./MfaChallengeForm";

export const dynamic = "force-dynamic";

/**
 * MFA sign-in challenge: reached after a successful password sign-in for an
 * MFA-enrolled account (the session exists at aal1). Completing the TOTP
 * challenge upgrades the session to aal2; a one-time recovery code grants a
 * short-lived signed recovery cookie instead. Both paths are enforced again
 * in requireStaff()/requireAdmin() — this page is the UX half of the gate.
 */
export default async function MfaChallengePage({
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
      JSON.stringify({ level: "error", action: "mfa-challenge:profile-query", code: profileError.code, message: profileError.message })
    );
    redirect("/login?error=server-error");
  }
  if (!profile || !profile.is_active) redirect("/login?error=deactivated");

  const { data: factors, error: factorsError } = await supabase.auth.mfa.listFactors();
  if (factorsError) {
    console.error(
      JSON.stringify({ level: "error", action: "mfa-challenge:list-factors", message: factorsError.message })
    );
    redirect("/login?error=server-error");
  }
  const factor = (factors?.totp ?? []).find((candidate) => candidate.status === "verified");
  if (!factor) {
    // Enrolled marker without a live verified factor (e.g. the GoTrue factor
    // was removed or lost mid-flow): route to enrollment so the user can
    // recover/re-enroll. `next` is preserved, and the enroll page decides
    // between "continue" and "re-enroll" based on ACTUAL factor state — so
    // this cannot loop between challenge and enroll.
    redirect(`/auth/mfa-enroll?next=${encodeURIComponent(safeNextPath(next))}`);
  }

  // Already satisfied (aal2 or a valid recovery grant) → continue to target.
  let assuranceLevel: string | null = null;
  let grantValid = false;
  try {
    const { data: assurance } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    assuranceLevel = assurance?.currentLevel ?? null;
    const grant = (await cookies()).get(MFA_RECOVERY_COOKIE_NAME)?.value;
    grantValid = (await verifyRecoveryGrantValue(grant, user.id)).valid;
  } catch (err) {
    console.error(
      JSON.stringify({ level: "error", action: "mfa-challenge:assurance-check-failed", message: String(err) })
    );
    // Fail safe: treat as not satisfied, render the challenge form
  }
  if (assuranceLevel === "aal2" || grantValid) {
    redirect(safeNextPath(next));
  }

  return (
    <main className="flex min-h-screen items-center justify-center px-4 py-12">
      <div className="w-full max-w-sm">
        <h1 className="mb-2 text-2xl font-semibold text-foreground">Two-step verification</h1>
        <p className="mb-6 text-sm text-muted">
          Enter the verification code from your authenticator app to finish signing in.
        </p>
        <MfaChallengeForm factorId={factor.id} next={safeNextPath(next)} />
        <form action={signOutAction} className="mt-6 text-center">
          <button
            type="submit"
            className="inline-flex min-h-[28px] items-center text-xs font-medium text-muted hover:text-foreground hover:underline"
          >
            Use a different account — sign out
          </button>
        </form>
      </div>
    </main>
  );
}
