"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import type { Profile } from "@/lib/server/auth";
import { cn } from "@/utils/format";
import { Icon } from "./icons";
import { visibleNavSections, type NavItem } from "./nav";
import { ThemeSwitcher } from "@/components/theme/theme-switcher";
import { useMessages } from "@/components/i18n/locale-provider";
import { LanguageSwitcher } from "@/components/i18n/language-switcher";
import { NotificationBell } from "@/components/notification/NotificationBell";
import { Button } from "@/components/ui/button";
import { GlobalSearch } from "@/components/ui/page-header";
import { StatusPill, MethodTag } from "@/components/ui/status-pill";

function BrandMark({ size = 34, onClick }: { size?: number; onClick?: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex shrink-0 items-center justify-center rounded-[4px] border border-dashed border-edge-strong font-serif text-[15px] font-semibold text-foreground hover:opacity-80 transition-opacity"
      style={{ width: size, height: size }}
      aria-label="Reload page"
    >
      RE
    </button>
  );
}

function isItemActive(active: string, item: NavItem): boolean {
  if (active === item.href) return true;
  if (item.href === "/dashboard" && active === "/dashboard") return true;
  if (item.href === "/financial/payments" && active.startsWith("/financial/payments")) return true;
  if (item.href === "/customers" && active.startsWith("/customers")) return true;
  if (item.href === "/bmrs" && active.startsWith("/bmrs")) return true;
  if (item.href === "/properties" && active.startsWith("/properties")) return true;
  if (item.href === "/projects" && active.startsWith("/projects")) return true;
  if (item.href === "/documents" && active.startsWith("/documents")) return true;
  if (item.href === "/settings" && active.startsWith("/settings")) return true;
  if (item.href === "/audit-logs" && active.startsWith("/audit-logs")) return true;
  if (item.href === "/trash" && active.startsWith("/trash")) return true;
  if (item.href === "/financial/installments" && active.startsWith("/financial/installments")) return true;
  if (item.href === "/financial/dev-charges" && active.startsWith("/financial/dev-charges")) return true;
  if (item.href === "/financial/refunds" && active.startsWith("/financial/refunds")) return true;
  if (item.href === "/financial/settlements" && active.startsWith("/financial/settlements")) return true;
  if (item.href === "/land-registration" && active.startsWith("/land-registration")) return true;
  return false;
}

function NavLink({
  item,
  active,
  onClick,
}: {
  item: NavItem;
  active: string;
  onClick?: () => void;
}) {
  const messages = useMessages();
  const isActive = isItemActive(active, item);
  return (
    <Link
      href={item.href}
      onClick={onClick}
      className={cn(
        "group relative flex items-center gap-2.5 rounded-[6px] px-2.5 py-1.5 text-[13px] leading-5 transition-colors",
        isActive
          ? "bg-accent-wash font-medium text-foreground"
          : "text-muted hover:bg-surface-muted hover:text-foreground"
      )}
    >
      {isActive ? (
        <span
          aria-hidden
          className="absolute -left-3 top-1/2 h-5 w-[2.5px] -translate-y-1/2 rounded-r-full bg-accent-strong"
        />
      ) : null}
      <Icon
        name={item.icon}
        className={cn(
          "h-4 w-4 shrink-0",
          isActive ? "text-accent" : "text-muted group-hover:text-foreground"
        )}
      />
      <span className="truncate">{messages.nav.items[item.labelKey]}</span>
    </Link>
  );
}

function SidebarNav({
  pathname,
  role,
  onNavigate,
}: {
  pathname: string;
  role: Profile["role"];
  onNavigate?: () => void;
}) {
  const messages = useMessages();
  const sections = visibleNavSections(role);
  return (
    <nav className="flex-1 overflow-y-auto px-4 pb-3 pt-2">
      {sections.map((section) => (
        <div key={section.id} className="mb-4 last:mb-0">
          <p className="mb-1.5 px-2.5 font-mono text-[10px] uppercase tracking-[1.3px] text-subtle">
            {messages.nav.sections[section.labelKey]}
          </p>
          <div className="space-y-0.5">
            {section.items.map((item) => (
              <NavLink
                key={item.href}
                item={item}
                active={pathname}
                onClick={onNavigate}
              />
            ))}
          </div>
        </div>
      ))}
    </nav>
  );
}

function UserMenu({ profile, onSignOut }: { profile: Profile; onSignOut: () => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const messages = useMessages();
  useEffect(() => {
    if (!open) return;
    const onPointer = (e: MouseEvent | TouchEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  const initials = profile.full_name
    .split(/\s+/)
    .map((w) => w.charAt(0))
    .slice(0, 2)
    .join("")
    .toUpperCase();
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="true"
        aria-expanded={open}
        className="flex items-center gap-2.5 rounded-[7px] border border-edge bg-surface py-1.5 pl-1.5 pr-2 transition-colors hover:bg-surface-muted"
      >
        <span
          aria-hidden
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[4px] border border-edge-strong bg-surface-muted font-serif text-[12.5px] leading-none text-foreground"
        >
          {initials}
        </span>
        <span className="hidden min-w-0 leading-tight xl:block">
          <span className="block max-w-[150px] truncate text-[12.8px] text-foreground">
            {profile.full_name}
          </span>
          <span className="block font-mono text-[9.5px] uppercase tracking-[1.3px] text-subtle">
            {profile.role === "ADMIN" ? "Administrator" : "Staff"}
          </span>
        </span>
        <Icon name="chevron" className="h-3.5 w-3.5 shrink-0 text-subtle" aria-hidden />
      </button>
      <div
        role="menu"
        aria-hidden={!open}
        data-open={open}
        className="popover absolute right-0 top-full z-50 mt-2 min-w-[230px] overflow-hidden rounded-[7px] border border-edge bg-surface-raised"
        style={{ boxShadow: "var(--shadow-card)" }}
      >
          <div className="border-b border-edge-soft px-3 py-2.5">
            <p className="truncate text-[13px] font-medium text-foreground">
              {profile.full_name}
            </p>
            <p className="mt-0.5 font-mono text-[10.5px] uppercase tracking-[0.6px] text-subtle">
              {profile.role === "ADMIN" ? "Administrator" : "Staff"}
            </p>
          </div>
          <div className="py-1">
            <Link
              href="/account"
              onClick={() => setOpen(false)}
              className="block px-3 py-2 text-[13px] text-foreground hover:bg-surface-muted"
              role="menuitem"
            >
              {messages.shell.accountSettings}
            </Link>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onSignOut();
              }}
              className="block w-full px-3 py-2 text-left text-[13px] text-brick hover:bg-surface-muted"
              role="menuitem"
            >
              {messages.shell.signOut}
            </button>
          </div>
      </div>
    </div>
  );
}

// Route chrome is localized: these hold catalog keys into
// messages.shell.eyebrows / titles / search, resolved in getRouteMeta().
const ROUTE_TITLES: { test: (p: string) => boolean; eyebrow: string; title: string; search: string }[] = [
  { test: (p) => p === "/dashboard", eyebrow: "overview", title: "dashboard", search: "global" },
  { test: (p) => p.startsWith("/customers"), eyebrow: "workspace", title: "customers", search: "customers" },
  { test: (p) => /^\/bmrs\/[^/]+/.test(p), eyebrow: "bmrFile", title: "bmrAccount", search: "bmrs" },
  { test: (p) => p.startsWith("/bmrs"), eyebrow: "workspace", title: "bmrs", search: "bmrs" },
  { test: (p) => /^\/properties\/[^/]+/.test(p), eyebrow: "inventory", title: "property", search: "properties" },
  { test: (p) => p.startsWith("/properties"), eyebrow: "inventory", title: "properties", search: "properties" },
  { test: (p) => /^\/projects\/[^/]+/.test(p), eyebrow: "portfolio", title: "project", search: "projects" },
  { test: (p) => p.startsWith("/projects"), eyebrow: "portfolio", title: "projects", search: "projects" },
  { test: (p) => p === "/financial/payments", eyebrow: "financial", title: "payments", search: "payments" },
  { test: (p) => p.startsWith("/financial/payments"), eyebrow: "financial", title: "payments", search: "payments" },
  { test: (p) => p.startsWith("/financial/installments"), eyebrow: "financial", title: "installments", search: "installments" },
  { test: (p) => p.startsWith("/financial/dev-charges"), eyebrow: "financial", title: "devCharges", search: "devCharges" },
  { test: (p) => p.startsWith("/financial/refunds"), eyebrow: "financial", title: "refunds", search: "refunds" },
  { test: (p) => p.startsWith("/financial/registration-charges"), eyebrow: "financial", title: "registrationCharges", search: "registrationCharges" },
  { test: (p) => p.startsWith("/financial/settlements"), eyebrow: "financial", title: "settlements", search: "settlements" },
  { test: (p) => p.startsWith("/ownership"), eyebrow: "ownership", title: "ownershipRegistration", search: "registrations" },
  { test: (p) => p.startsWith("/land-registration"), eyebrow: "registration", title: "landRegistration", search: "registrations" },
  { test: (p) => p.startsWith("/documents"), eyebrow: "records", title: "documents", search: "documents" },
  { test: (p) => p.startsWith("/audit-logs"), eyebrow: "records", title: "auditLogs", search: "auditLogs" },
  { test: (p) => p.startsWith("/trash"), eyebrow: "records", title: "trash", search: "trash" },
  { test: (p) => p.startsWith("/settings"), eyebrow: "system", title: "settings", search: "settings" },
  { test: (p) => p.startsWith("/account"), eyebrow: "system", title: "account", search: "account" },
  { test: (p) => p === "/search", eyebrow: "workspace", title: "search", search: "global" },
];

function getRouteMeta(pathname: string, messages: ReturnType<typeof useMessages>) {
  const found = ROUTE_TITLES.find((r) => r.test(pathname));
  return found
    ? {
        eyebrow: messages.shell.eyebrows[found.eyebrow],
        title: messages.shell.titles[found.title],
        search: messages.shell.search[found.search],
      }
    : {
        eyebrow: messages.shell.eyebrows.meridian,
        title: messages.shell.titles.realEstateOs,
        search: messages.shell.search.generic,
      };
}

function ContextAction({ pathname }: { pathname: string }) {
  const messages = useMessages();
  // Batch 4W: these quick actions are class-A normal operations, available to
  // every company member (STAFF and ADMIN alike); destructive actions have no
  // context shortcut here.
  if (pathname === "/dashboard") {
    return (
      <Link href="/bmrs/new">
        <Button variant="primary" size="sm">
          <Icon name="plus" className="h-3.5 w-3.5" />
          {messages.shell.newBmr}
        </Button>
      </Link>
    );
  }
  if (pathname === "/properties" || pathname.startsWith("/properties?")) {
    return (
      <Link href="/properties/new">
        <Button variant="primary" size="sm">
          <Icon name="plus" className="h-3.5 w-3.5" />
          {messages.shell.newProperty}
        </Button>
      </Link>
    );
  }
  if (pathname === "/financial/payments" || pathname.startsWith("/financial/payments")) {
    return (
      <Link href="/financial/payments/new">
        <Button variant="primary" size="sm">
          <Icon name="plus" className="h-3.5 w-3.5" />
          {messages.shell.recordPayment}
        </Button>
      </Link>
    );
  }
  if (pathname === "/customers" || pathname.startsWith("/customers?")) {
    /* The Customers page renders its own page-level "New Customer" CTA, so the
       header shortcut is a duplicate on phones — and at 320–390px it squeezed
       the route identity (eyebrow/title) down to ~34px. Keep the shortcut from
       `sm` up, where the header has room; narrow screens use the page CTA. */
    return (
      <Link href="/customers/new" className="hidden sm:block">
        <Button variant="primary" size="sm">
          <Icon name="plus" className="h-3.5 w-3.5" />
          {messages.shell.newCustomer}
        </Button>
      </Link>
    );
  }
  return null;
}

export function AppShell({ profile, children }: { profile: Profile; children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const searchTriggerRef = useRef<HTMLButtonElement | null>(null);
  const restoreSearchFocusRef = useRef(false);
  const messages = useMessages();
  const meta = getRouteMeta(pathname, messages);
  // Reset transient UI state on navigation (e.g. close the mobile drawer).
  const [lastPathname, setLastPathname] = useState(pathname);
  if (lastPathname !== pathname) {
    setLastPathname(pathname);
    setDrawerOpen(false);
    setMobileSearchOpen(false);
  }

  const signingOutRef = useRef(false);

  const handleSignOut = useCallback(async () => {
    if (signingOutRef.current) return;
    signingOutRef.current = true;
    try {
      const { signOutAction } = await import("@/app/actions/auth");
      await signOutAction();
    } finally {
      // signOutAction performs a server-side redirect("/login").
      // No client-side navigation needed; the browser will follow the redirect.
    }
  }, []);

  useEffect(() => {
    if (!drawerOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDrawerOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [drawerOpen]);

  // Mobile header search: Escape dismisses the whole search surface, but only
  // after the GlobalSearch input has had its own Escape pass (it calls
  // preventDefault when it closes the dropdown), so the first Escape closes
  // the result list and a second Escape closes the search itself.
  useEffect(() => {
    if (!mobileSearchOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) {
        restoreSearchFocusRef.current = true;
        setMobileSearchOpen(false);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [mobileSearchOpen]);

  // Return focus to the search trigger when the mobile search is dismissed
  // without a navigation, so keyboard focus is never stranded on a removed node.
  useEffect(() => {
    if (mobileSearchOpen || !restoreSearchFocusRef.current) return;
    restoreSearchFocusRef.current = false;
    searchTriggerRef.current?.focus();
  }, [mobileSearchOpen]);

  function closeMobileSearch() {
    restoreSearchFocusRef.current = true;
    setMobileSearchOpen(false);
  }

  return (
    <>
      {/* Desktop sidebar */}
      <aside
        className="fixed inset-y-0 left-0 z-30 hidden w-[254px] flex-col border-r border-edge-soft bg-surface lg:flex"
        aria-label="Primary"
      >
        <div className="flex h-[72px] shrink-0 items-center gap-2.5 border-b border-edge-soft px-4">
          <BrandMark onClick={() => window.location.reload()} />
          <div className="min-w-0 leading-tight">
            <p className="truncate font-serif text-[15px] font-semibold text-foreground">
              Meridian
            </p>
            <p className="truncate font-mono text-[9.5px] uppercase tracking-[1.3px] text-subtle">
              Real Estate OS
            </p>
          </div>
        </div>
        <SidebarNav pathname={pathname} role={profile.role} />
        <div className="shrink-0 border-t border-edge-soft px-4 py-3">
          <p className="truncate font-mono text-[10.5px] uppercase tracking-[1.3px] text-subtle">
            Internal Workspace
          </p>
          <p className="mt-0.5 truncate text-[12.5px] text-muted">
            Signed in as <span className="text-foreground">{profile.full_name}</span>
          </p>
        </div>
      </aside>

      {/* Mobile drawer */}
      <div
        className={`fixed inset-0 z-40 lg:hidden ${drawerOpen ? "" : "pointer-events-none"}`}
        role="dialog"
        aria-modal="true"
        aria-label="Navigation"
        inert={!drawerOpen}
      >
        <div
          className="backdrop-layer fixed inset-0"
          data-open={drawerOpen}
          style={{ background: "var(--overlay)" }}
          onClick={() => setDrawerOpen(false)}
          aria-hidden
        />
          <aside
            className="drawer-layer fixed inset-y-0 left-0 z-10 flex w-[260px] flex-col border-r border-edge-soft bg-surface"
            data-open={drawerOpen}
            style={{ boxShadow: "var(--shadow-card)" }}
          >
            <div className="flex h-[64px] shrink-0 items-center justify-between border-b border-edge-soft px-4">
              <div className="flex items-center gap-2.5">
                <BrandMark onClick={() => window.location.reload()} />
                <div className="leading-tight">
                  <p className="font-serif text-[15px] font-semibold text-foreground">Meridian</p>
                  <p className="font-mono text-[9.5px] uppercase tracking-[1.3px] text-subtle">
                    Real Estate OS
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                aria-label="Close menu"
                className="rounded-[4px] p-1.5 text-muted hover:bg-surface-muted hover:text-foreground"
              >
                <Icon name="close" className="h-4 w-4" />
              </button>
            </div>
            <SidebarNav pathname={pathname} role={profile.role} onNavigate={() => setDrawerOpen(false)} />
            <div className="shrink-0 border-t border-edge-soft px-4 py-3">
              <div className="mb-3">
                <LanguageSwitcher />
              </div>
              <p className="truncate text-[12.5px] text-muted">
                {messages.shell.signedInAs} <span className="text-foreground">{profile.full_name}</span>
              </p>
              <button
                type="button"
                onClick={handleSignOut}
                className="mt-2 inline-flex items-center gap-1.5 text-[12.5px] font-medium text-brick hover:opacity-80"
              >
                <Icon name="signout" className="h-3.5 w-3.5" />
                {messages.shell.signOut}
              </button>
            </div>
        </aside>
      </div>

      {/* Main column */}
      <div className="flex min-h-screen flex-col lg:pl-[254px]">
        <header
          className="sticky top-0 z-20 flex items-center gap-1.5 border-b border-edge-soft bg-background/95 px-3 py-3 backdrop-blur sm:gap-3 sm:px-6 sm:py-3.5 lg:px-8"
        >
          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            aria-label="Open menu"
            className="rounded-[4px] border border-edge bg-surface p-1.5 text-muted hover:bg-surface-muted hover:text-foreground sm:p-2 lg:hidden"
          >
            <Icon name="menu" />
          </button>
          <div
            className={cn(
              "min-w-0 flex-1",
              mobileSearchOpen && "hidden lg:block"
            )}
          >
            <p className="truncate font-mono text-[9.5px] uppercase tracking-[1.3px] text-subtle">
              {meta.eyebrow}
            </p>
            <p className="truncate font-serif text-[15.5px] leading-tight text-foreground min-[400px]:text-[17.5px] sm:text-[19px]">
              {meta.title}
            </p>
          </div>

          <div
            className={cn(
              "min-w-0 max-w-[380px] flex-1",
              mobileSearchOpen ? "block" : "hidden md:block"
            )}
          >
            <GlobalSearch
              key={mobileSearchOpen ? "mobile-open" : "closed"}
              placeholder={meta.search}
              autoFocus={mobileSearchOpen}
            />
          </div>

          <div className="ml-auto flex shrink-0 items-center gap-1.5">
            <div className={cn(mobileSearchOpen && "hidden lg:block")}>
              <ContextAction pathname={pathname} />
            </div>
            <div className="hidden sm:block">
              <LanguageSwitcher compact />
            </div>
            <div className="hidden sm:block">
              <ThemeSwitcher compact />
            </div>
            <NotificationBell userId={profile.id} />
            <div className="lg:hidden">
              <button
                ref={searchTriggerRef}
                type="button"
                onClick={() => (mobileSearchOpen ? closeMobileSearch() : setMobileSearchOpen(true))}
                aria-label={mobileSearchOpen ? "Close search" : "Search"}
                aria-expanded={mobileSearchOpen}
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[4px] border border-edge text-muted transition-colors hover:bg-surface-muted hover:text-foreground"
              >
                <Icon name={mobileSearchOpen ? "close" : "search"} className="h-4 w-4" />
              </button>
            </div>
            <div className="hidden lg:block">
              <UserMenu profile={profile} onSignOut={handleSignOut} />
            </div>
          </div>
        </header>

        <main className="flex-1 px-4 pb-16 pt-5 sm:px-6 sm:pt-6 lg:px-8 lg:pb-12 lg:pt-7">
          <div key={pathname} className="page-enter">
            {children}
          </div>
        </main>
      </div>
    </>
  );
}

export { StatusPill, MethodTag };
