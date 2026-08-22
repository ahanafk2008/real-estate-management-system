import type { User } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import type { Database } from "@/lib/supabase/types";
import { AuthError, NotActiveError, NotAdminError } from "@/lib/server/errors";

export type Profile = Pick<
  Database["public"]["Tables"]["profiles"]["Row"],
  "id" | "full_name" | "role" | "phone" | "is_active"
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
    .select("id, full_name, role, phone, is_active")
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
    .select("id, full_name, role, phone, is_active")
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

export async function signOut(): Promise<void> {
  const supabase = await createClient();
  await supabase.auth.signOut();
}

function mapAuthMessage(message: string): string {
  const lower = message.toLowerCase();
  if (lower.includes("invalid login credentials")) return "Invalid email or password.";
  if (lower.includes("email not confirmed")) return "Please confirm your email address first.";
  return message;
}