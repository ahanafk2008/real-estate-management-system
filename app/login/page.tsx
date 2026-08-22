import LoginForm from "./LoginForm";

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
        : null;

  return (
    <main className="flex flex-1 items-center justify-center bg-background px-6 py-16">
      <div className="w-full max-w-sm">
        <h1 className="mb-6 text-2xl font-semibold text-foreground">Sign in</h1>
        <LoginForm initialError={initialError} />
      </div>
    </main>
  );
}