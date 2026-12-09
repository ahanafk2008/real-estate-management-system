import Link from "next/link";
import { Metadata } from "next";

export const metadata: Metadata = {
  title: "Page not found · Real Estate ERP",
  description: "The requested page could not be found.",
};

export default function NotFound() {
  return (
    <main className="flex min-h-screen items-center justify-center px-6 py-16 bg-background">
      <div className="w-full max-w-sm space-y-6 text-center">
        <div className="flex flex-col items-center gap-3">
          <div className="flex h-[48px] w-[48px] items-center justify-center rounded-[6px] border border-dashed border-edge-strong font-serif text-[20px] font-semibold text-foreground">
            RE
          </div>
          <div className="leading-tight">
            <p className="font-serif text-[22px] font-semibold text-foreground">Meridian</p>
            <p className="font-mono text-[10px] uppercase tracking-[1.3px] text-subtle">Real Estate OS</p>
          </div>
        </div>

        <div className="space-y-2">
          <h1 className="font-serif text-[32px] font-normal text-foreground">404</h1>
          <p className="text-sm text-muted">Page not found</p>
        </div>

        <p className="text-sm text-muted">
          The page you&apos;re looking for doesn&apos;t exist or has been moved.
        </p>

        <Link
          href="/dashboard"
          className="inline-flex min-h-[40px] items-center justify-center rounded-md bg-accent px-4 py-2 text-sm font-medium text-accent-foreground transition-colors hover:bg-accent-hover"
        >
          Go to Dashboard
        </Link>

        <p className="text-xs text-subtle">
          If you believe this is an error, please contact your administrator.
        </p>
      </div>
    </main>
  );
}