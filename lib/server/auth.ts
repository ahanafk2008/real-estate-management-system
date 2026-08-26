import type { User } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import type { Database } from "@/lib/supabase/types";
import { AuthError, NotActiveError, NotAdminError } from "@/lib/server/errors";

export type Profile = Pick<
  Database["public"]["Tables"]["profiles"]["Row"],
  "id" | "full_name" | "role" | "phone" | "is_active" | "created_at" | "updated_at"
>;

export interface StaffSession {
  user: User;
  profile: Profile;
}

export async function getCurrentProfile(): Promise<StaffSession | null> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;

  const { data: profile } = await supabase
    .from("profiles")
    .select("id, full_name, role, phone, is_active, created_at, updated_at")
    .eq("id", user.id)
    .maybeSingle();

  if (!profile) return null;
  return { user, profile };
}

export async function requireStaff(): Promise<StaffSession> {
  const session = await getCurrentProfile();
  if (!session) throw new AuthError("You must be signed in.");
  if (!session.profile.is_active) throw new NotActiveError();
  return session;
}

export async function requireAdmin(): Promise<StaffSession> {
  const session = await requireStaff();
  if (session.profile.role !== "ADMIN") throw new NotAdminError();
  return session;
}

export async function signIn(email: string, password: string): Promise<StaffSession> {
  const supabase = await createClient();

  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) throw new AuthError(mapAuthMessage(error.message));

  const { data: profile } = await supabase
    .from("profiles")
    .select("id, full_name, role, phone, is_active, created_at, updated_at")
    .eq("id", data.user.id)
    .maybeSingle();

  if (!profile) {
    await supabase.auth.signOut();
    throw new AuthError("This account has no staff profile.");
  }
  if (!profile.is_active) {
    await supabase.auth.signOut();
    throw new NotActiveError("Your account has been deactivated.");
  }

  return { user: data.user, profile };
}

export interface SignUpResult {
  user: User;
  /**
   * True if the account is ready to use immediately (email verification is
   * not required or has already been completed by the identity provider).
   * False means the user must confirm their email before they can sign in.
   */
  ready: boolean;
}

export async function signUp(email: string, password: string, fullName: string): Promise<SignUpResult> {
  const supabase = await createClient();
  const trimmedName = fullName.trim();
  if (!trimmedName) throw new AuthError("Please provide your name.");

  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: { data: { full_name: trimmedName } },
  });
  if (error) throw new AuthError(mapAuthMessage(error.message));
  if (!data.user) throw new AuthError("Account creation failed.");

  // The 00026 trigger creates the matching profiles row automatically; if the
  // trigger is absent for any reason, the user is created without a profile
  // and sign-in will fail with a "no staff profile" error. The trigger is the
  // single source of truth; we do not create the profile here.
  return {
    user: data.user,
    ready: !!data.session,
  };
}

export async function signInWithGoogle(): Promise<string> {
  const supabase = await createClient();
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: {
      redirectTo: buildOAuthCallbackUrl(),
    },
  });
  if (error) throw new AuthError(mapAuthMessage(error.message));
  if (!data?.url) throw new AuthError("Google sign-in could not be started.");
  return data.url;
}

function buildOAuthCallbackUrl(): string {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  // Use the deployment origin for the redirect target so the callback is
  // reachable in both local and hosted environments.
  return `${url}/auth/callback`;
}

export async function signOut(): Promise<void> {
  const supabase = await createClient();
  await supabase.auth.signOut();
}

function mapAuthMessage(message: string): string {
  const lower = message.toLowerCase();
  if (lower.includes("invalid login credentials")) return "Invalid email or password.";
  if (lower.includes("email not confirmed")) return "Please confirm your email address first.";
  if (lower.includes("user already registered")) return "An account with this email already exists.";
  if (lower.includes("password should be")) return "Password is too weak. Use at least 8 characters.";
  if (lower.includes("rate limit")) return "Too many attempts. Please try again in a few minutes.";
  return message;
}