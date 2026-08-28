import { redirect } from "next/navigation";
import { getCurrentProfile } from "@/lib/server/auth";
import ResetPasswordForm from "./ResetPasswordForm";

export const dynamic = "force-dynamic";

export const metadata = { title: "Set a new password — Meridian" };

/**
 * Set-new-password page (forgot-password flow, step 2).
 *
 * Only reachable with a live recovery-authenticated session established by
 * /auth/reset-password (PKCE email-link verification) — direct visits without
 * a session are bounced to /login. The proxy would also gate this path, but
 * the check here is the authoritative server-side one.
 */
export default async function ResetPasswordPage() {
  const session = await getCurrentProfile();
  if (!session) redirect("/login");
  if (!session.profile.is_active) redirect("/login?error=deactivated");

  return (
    <main className="flex flex-1 items-center justify-center bg-background px-6 py-16">
      <div className="w-full max-w-sm space-y-6">
        <div>
          <h1 className="font-serif text-[26px] font-normal text-foreground">
            Set a new password
          </h1>
          <p className="mt-1 text-sm text-muted">
            Your reset link is verified. Choose a new password for your account.
          </p>
        </div>
        <ResetPasswordForm />
      </div>
    </main>
  );
}
