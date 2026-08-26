import LoginForm from "./LoginForm";
import GoogleSignInButton from "./GoogleSignInButton";

export const dynamic = "force-dynamic";

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const { error } = await searchParams;
  const initialError =
    error === "deactivated"
      ? "Your account has been deactivated."
      : error === "no-profile"
        ? "This account has no staff profile."
        : error
          ? "We couldn't complete Google sign-in. Please try again."
          : null;

  return (
    <main className="flex flex-1 items-center justify-center bg-background px-6 py-16">
      <div className="w-full max-w-sm space-y-6">
        <div>
          <h1 className="mb-2 text-2xl font-semibold text-foreground">Sign in</h1>
          <p className="text-sm text-muted">Welcome back.</p>
        </div>
        <GoogleSignInButton />
        <div className="relative">
          <div className="absolute inset-0 flex items-center" aria-hidden>
            <div className="w-full border-t border-edge" />
          </div>
          <div className="relative flex justify-center text-xs uppercase">
            <span className="bg-background px-2 text-muted">Or with email</span>
          </div>
        </div>
        <LoginForm initialError={initialError} />
        <p className="text-center text-sm text-muted">
          New here?{" "}
          <a href="/signup" className="font-medium text-foreground hover:underline">
            Create an account
          </a>
        </p>
      </div>
    </main>
  );
}