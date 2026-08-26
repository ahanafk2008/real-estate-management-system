import SignupForm from "./SignupForm";
import { signInWithGoogleAction } from "@/app/actions/auth";
import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

async function startGoogle() {
  "use server";
  const result = await signInWithGoogleAction();
  if (!result.ok) {
    // Bounce back to signup with the error so the user can try again.
    redirect(`/signup?error=${encodeURIComponent(result.error.message)}`);
  }
  redirect(result.data.url);
}

export default function SignupPage() {
  return (
    <main className="flex flex-1 items-center justify-center bg-background px-6 py-16">
      <div className="w-full max-w-sm space-y-6">
        <div>
          <h1 className="text-2xl font-semibold text-foreground">Create your account</h1>
          <p className="mt-1 text-sm text-muted">Your own private workspace. Empty until you add data.</p>
        </div>
        <SignupForm />
        <div className="relative">
          <div className="absolute inset-0 flex items-center" aria-hidden>
            <div className="w-full border-t border-edge" />
          </div>
          <div className="relative flex justify-center text-xs uppercase">
            <span className="bg-background px-2 text-muted">Or</span>
          </div>
        </div>
        <form action={startGoogle}>
          <button
            type="submit"
            className="w-full rounded-md border border-edge-strong bg-surface px-3 py-2 text-sm font-medium text-foreground transition-colors hover:bg-surface-muted"
          >
            Continue with Google
          </button>
        </form>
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
