import { requireStaff } from "@/lib/server/auth";
import { AppShell } from "@/components/layout/AppShell";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { profile } = await requireStaff();
  return (
    <AppShell profile={profile}>
      <div className="mx-auto w-full max-w-7xl pb-16 md:pb-8">{children}</div>
    </AppShell>
  );
}
