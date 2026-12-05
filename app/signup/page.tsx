import SignupForm from "./SignupForm";
import GoogleSignInButton from "../login/GoogleSignInButton";

export const dynamic = "force-dynamic";

export default async function SignupPage({
  searchParams,
}: {
  searchParams: Promise<{ invite?: string; error?: string }>;
}) {
  // Batch 4Z Phase 2: a public signup ALWAYS provisions a brand-new private
  // company with the user as its ADMIN (migration 00075, handle_new_user Case
  // B). The only thing this page can additionally carry is an invitation
  // token (?invite=...) from an ADMIN-issued staff invitation — and even then
  // the invitation row, never this URL, decides the company and the STAFF
  // role server-side. There is deliberately NO company selector, NO company
  // id field, NO role selector and NO way to join an existing company here.
  const { invite, error } = await searchParams;
  // The token is a 64-char hex string minted by Postgres; anything else is
  // ignored so a tampered value can never ride into signup metadata.
  const invitationToken =
    typeof invite === "string" && /^[A-Za-z0-9]{64}$/.test(invite) ? invite : undefined;
  const errorMessage = typeof error === "string" && error.trim() ? error : null;

  return (
    <main className="flex flex-1 items-center justify-center bg-background px-6 py-16">
      <div className="w-full max-w-sm space-y-6">
        <div>
          <h1 className="text-2xl font-semibold text-foreground">Create your account</h1>
          <p className="mt-1 text-sm text-muted">
            {invitationToken
              ? "Create your account to join the workspace you were invited to as a staff member."
              : "Your own private workspace. Empty until you add data."}
          </p>
        </div>
        {errorMessage ? (
          <p role="alert" className="text-sm text-danger">
            {errorMessage}
          </p>
        ) : null}
        <SignupForm invited={!!invitationToken} invitationToken={invitationToken} />
        <div className="relative">
          <div className="absolute inset-0 flex items-center" aria-hidden>
            <div className="w-full border-t border-edge" />
          </div>
          <div className="relative flex justify-center text-xs uppercase">
            <span className="bg-background px-2 text-muted">Or</span>
          </div>
        </div>
        <GoogleSignInButton inviteToken={invitationToken ?? null} />
        <p className="text-center text-sm text-muted">
          Already have an account?{" "}
          <a href="/login" className="font-medium text-foreground hover:underline">
            Sign in
          </a>
        </p>
      </div>
    </main>
  );
}
