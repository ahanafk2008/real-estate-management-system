import LoginForm from "./LoginForm";
import GoogleSignInButton from "./GoogleSignInButton";

export const dynamic = "force-dynamic";

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{
    error?: string;
    reset?: string;
    reset_error?: string;
    confirmed?: string;
    confirm_error?: string;
    invite?: string;
  }>;
}) {
  const { error, reset, reset_error, confirmed, confirm_error, invite } = await searchParams;
  // Batch 4Z Phase 2: an invited recipient signing in with an existing account
  // returns here after authentication and completes the invitation (the token
  // is re-validated by the DB RPC; the invitation row alone decides company +
  // STAFF role). The token is never an authority for anything else.
  const invitationToken =
    typeof invite === "string" && /^[A-Za-z0-9]{64}$/.test(invite) ? invite : null;
  const initialError =
    error === "deactivated"
      ? "Your account has been deactivated."
      : error === "no-profile"
        ? "This account has no staff profile."
        : error === "server-error"
          ? "Something went wrong on our side. Please try again."
          : error === "oauth_cancelled"
            ? "Google sign-in was cancelled."
            : error
              ? "We couldn't complete Google sign-in. Please try again."
            : reset_error
              ? "Your password reset link is invalid or has expired. Please request a new one."
              : confirm_error
                ? "Your email confirmation link is invalid or has expired. If your account was already confirmed, sign in below; otherwise sign up again."
                : null;
  const resetNotice = reset
    ? "Your password has been updated. Sign in with your new password."
    : null;
  const confirmedNotice = confirmed
    ? "Email confirmed. Your account is active — sign in to continue."
    : null;

  return (
    <main className="flex flex-1 items-center justify-center bg-background px-6 py-16">
      <div className="w-full max-w-sm space-y-6">
        <div className="flex items-center gap-3">
          <div className="flex h-[34px] w-[34px] items-center justify-center rounded-[4px] border border-dashed border-edge-strong font-serif text-[15px] font-semibold text-foreground">
            RE
          </div>
          <div className="leading-tight">
            <p className="font-serif text-[18px] font-semibold text-foreground">Meridian</p>
            <p className="font-mono text-[9.5px] uppercase tracking-[1.3px] text-subtle">
              Real Estate OS
            </p>
          </div>
        </div>
        <div>
          <h1 className="font-serif text-[26px] font-normal text-foreground">Sign in</h1>
          <p className="mt-1 text-sm text-muted">Welcome back.</p>
        </div>
        <GoogleSignInButton inviteToken={invitationToken} />
        <div className="relative">
          <div className="absolute inset-0 flex items-center" aria-hidden>
            <div className="w-full border-t border-edge" />
          </div>
          <div className="relative flex justify-center text-xs uppercase">
            <span className="bg-background px-2 font-mono text-[10.5px] tracking-[0.6px] text-subtle">
              Or with email
            </span>
          </div>
        </div>
        {resetNotice ? (
          <p role="status" className="text-sm text-success">
            {resetNotice}
          </p>
        ) : null}
        {confirmedNotice ? (
          <p role="status" className="text-sm text-success">
            {confirmedNotice}
          </p>
        ) : null}
        <LoginForm initialError={initialError} inviteToken={invitationToken} />
        <p className="text-center text-sm text-muted">
          New here?{" "}
          <a href="/signup" className="inline-flex min-h-[28px] items-center font-medium text-foreground hover:underline">
            Create an account
          </a>
        </p>
      </div>
    </main>
  );
}
