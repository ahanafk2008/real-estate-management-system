"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import type { Profile } from "@/lib/server/auth";
import { cn } from "@/utils/format";
import { Icon } from "./icons";
import { visibleNav, type NavItem } from "./nav";
import { ThemeSwitcher } from "@/components/theme/theme-switcher";
import { NotificationBell } from "@/components/notification/NotificationBell";

const bottomTabs = [
  { label: "Home", href: "/dashboard", icon: "grid" },
  { label: "BMR", href: "/bmrs", icon: "account" },
  { label: "Customers", href: "/customers", icon: "users" },
  { label: "Payments", href: "/financial/payments", icon: "money" },
  { label: "More", href: "#more", icon: "menu" },
];

function NavLink({
  item,
  collapsed,
  active,
  onClick,
}: {
  item: NavItem;
  collapsed?: boolean;
  active: string;
  onClick?: () => void;
}) {
  const isActive =
    active === item.href ||
    (item.children && active.startsWith(item.href)) ||
    (item.children?.some((c) => active.startsWith(c.href)) ?? false);
  const base = "flex items-center gap-2.5 rounded-md px-2.5 py-2 text-sm font-medium transition-colors";
  return (
    <div>
      <Link
        href={item.href}
        onClick={onClick}
        title={collapsed ? item.label : undefined}
        className={cn(
          base,
          isActive ? "bg-surface-muted text-foreground" : "text-muted hover:bg-surface-muted hover:text-foreground",
          collapsed && "justify-center px-2"
        )}
      >
        <Icon name={item.icon} className="h-[18px] w-[18px] shrink-0" />
        {!collapsed ? <span className="truncate">{item.label}</span> : null}
      </Link>
      {!collapsed && item.children?.length ? (
        <div className="mt-0.5 ml-2 space-y-0.5 border-l border-edge pl-3">
          {item.children.map((c) => (
            <Link
              key={c.href}
              href={c.href}
              onClick={onClick}
              className={cn(
                "block rounded-md px-2 py-1.5 text-[13px] font-medium",
                active === c.href
                  ? "bg-surface-muted text-foreground"
                  : "text-muted hover:text-foreground"
              )}
            >
              {c.label}
            </Link>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function AppShell({ profile, children }: { profile: Profile; children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [collapsed, setCollapsed] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const nav = visibleNav(profile.role);
  const isAdmin = profile.role === "ADMIN";

  async function handleSignOut() {
    const { signOutAction } = await import("@/app/actions/auth");
    await signOutAction();
    router.push("/login");
    router.refresh();
  }

  const SidebarContent = (
    <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-4">
      {nav.map((item) => (
        <NavLink
          key={item.href}
          item={item}
          collapsed={collapsed}
          active={pathname}
          onClick={() => setDrawerOpen(false)}
        />
      ))}
    </nav>
  );

  const Brand = (
    <div className={cn("flex h-14 shrink-0 items-center gap-2.5 border-b border-edge px-4", collapsed && "justify-center px-2")}>
      <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-accent text-[11px] font-bold text-accent-foreground">
        RE
      </div>
      {!collapsed ? (
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-foreground">Real Estate ERP</p>
          <p className="truncate text-[11px] text-muted">Management System</p>
        </div>
      ) : null}
    </div>
  );

  const Footer = (
    <div className="shrink-0 border-t border-edge p-3">
      <div className="flex items-center gap-2.5">
        <Link
          href="/account"
          onClick={() => setDrawerOpen(false)}
          aria-label="Open account page"
          className={cn(
            "flex min-w-0 flex-1 items-center gap-2.5 rounded-md p-1 text-left transition-colors hover:bg-surface-muted",
            collapsed && "justify-center"
          )}
        >
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-surface-muted text-xs font-semibold text-foreground">
            {profile.full_name.slice(0, 2).toUpperCase()}
          </div>
          {!collapsed ? (
            <div className="min-w-0 flex-1">
              <p className="truncate text-[13px] font-medium text-foreground">{profile.full_name}</p>
              <p className="text-[11px] text-muted">{profile.role === "ADMIN" ? "Administrator" : "Staff"}</p>
            </div>
          ) : null}
        </Link>
        {!collapsed ? (
          <button type="button" onClick={handleSignOut} aria-label="Sign out" className="rounded-md p-1.5 text-muted hover:bg-surface-muted hover:text-foreground">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" className="h-4 w-4" aria-hidden>
              <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 9V5.25A2.25 2.25 0 0013.5 3h-6a2.25 2.25 0 00-2.25 2.25v13.5A2.25 2.25 0 007.5 21h6a2.25 2.25 0 002.25-2.25V15m3 0l3-3m0 0l-3-3m3 3H9" />
            </svg>
          </button>
        ) : null}
      </div>
      <div className="mt-2 flex justify-center border-t border-edge pt-2">
        <ThemeSwitcher compact />
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop sidebar */}
      <aside
        className={cn(
          "fixed inset-y-0 left-0 z-30 hidden flex-col border-r border-edge bg-surface transition-[width] duration-150 lg:flex",
          collapsed ? "w-16" : "w-60"
        )}
      >
        {Brand}
        {SidebarContent}
        {Footer}
        <button
          type="button"
          onClick={() => setCollapsed((c) => !c)}
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          className="absolute -right-3 top-14 hidden h-6 w-6 items-center justify-center rounded-full border border-edge bg-surface text-muted shadow-sm hover:text-foreground lg:flex"
        >
          <svg viewBox="0 0 20 20" fill="currentColor" className={cn("h-3.5 w-3.5 transition-transform", collapsed && "rotate-180")} aria-hidden>
            <path fillRule="evenodd" d="M12.79 5.23a.75.75 0 01-.02 1.06L8.832 10l3.938 3.71a.75.75 0 11-1.04 1.08l-4.5-4.25a.75.75 0 010-1.08l4.5-4.25a.75.75 0 011.06.02z" clipRule="evenodd" />
          </svg>
        </button>
      </aside>

      {/* Mobile drawer */}
      {drawerOpen ? (
        <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true">
          <div className="fixed inset-0 bg-overlay" onClick={() => setDrawerOpen(false)} />
          <aside className="fixed inset-y-0 left-0 z-10 flex w-72 flex-col bg-surface shadow-xl">
            <div className="flex items-center justify-between pr-3">
              {Brand}
              <button type="button" onClick={() => setDrawerOpen(false)} aria-label="Close menu" className="rounded-md p-1.5 text-muted hover:bg-surface-muted">
                <svg viewBox="0 0 20 20" fill="currentColor" className="h-5 w-5" aria-hidden>
                  <path d="M6.28 5.22a.75.75 0 00-1.06 1.06L8.94 10l-3.72 3.72a.75.75 0 101.06 1.06L10 11.06l3.72 3.72a.75.75 0 101.06-1.06L11.06 10l3.72-3.72a.75.75 0 00-1.06-1.06L10 8.94 6.28 5.22z" />
                </svg>
              </button>
            </div>
            <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-4">
              {nav.map((item) => (
                <NavLink key={item.href} item={item} active={pathname} onClick={() => setDrawerOpen(false)} />
              ))}
            </nav>
            {Footer}
          </aside>
        </div>
      ) : null}

      {/* Main */}
      <div className={cn("flex min-h-screen flex-col", collapsed ? "lg:pl-16" : "lg:pl-60")}>
        {/* Top bar (mobile/tablet; on desktop only the notification bell remains) */}
        <header className="sticky top-0 z-20 flex h-14 items-center gap-3 border-b border-edge bg-surface/90 px-4 backdrop-blur">
          <button type="button" onClick={() => setDrawerOpen(true)} aria-label="Open menu" className="rounded-md p-2 text-muted hover:bg-surface-muted lg:hidden">
            <Icon name="menu" />
          </button>
          <p className="min-w-0 flex-1 truncate text-sm font-semibold text-foreground lg:hidden">Real Estate ERP</p>
          <div className="ml-auto flex shrink-0 items-center gap-2">
            <NotificationBell userId={profile.id} />
            <div className="flex shrink-0 items-center gap-2 lg:hidden">
              <ThemeSwitcher compact />
              <Link
                href="/account"
                aria-label="Open account settings"
                className="flex h-8 w-8 items-center justify-center rounded-full bg-surface-muted text-xs font-semibold text-foreground"
              >
                {profile.full_name.slice(0, 2).toUpperCase()}
              </Link>
            </div>
          </div>
        </header>

        <main className="flex-1 px-4 py-5 sm:px-6 lg:px-8">{children}</main>

        {/* Bottom navigation (phone only) */}
        <nav className="fixed inset-x-0 bottom-0 z-20 grid grid-cols-5 border-t border-edge bg-surface md:hidden" aria-label="Mobile">
          {bottomTabs.slice(0, 4).map((tab) => {
            const active = pathname === tab.href || (tab.href !== "/dashboard" && pathname.startsWith(tab.href));
            return (
              <Link
                key={tab.label}
                href={tab.href}
                className={cn(
                  "flex flex-col items-center gap-0.5 py-2 text-[10px] font-medium",
                  active ? "text-foreground" : "text-muted"
                )}
              >
                <Icon name={tab.icon} className="h-5 w-5" />
                {tab.label}
              </Link>
            );
          })}
          <button
            type="button"
            onClick={() => setMoreOpen((o) => !o)}
            className={cn("flex flex-col items-center gap-0.5 py-2 text-[10px] font-medium", moreOpen ? "text-foreground" : "text-muted")}
          >
            <Icon name="menu" className="h-5 w-5" />
            More
          </button>
        </nav>
        <div className="h-14 md:hidden" aria-hidden />
      </div>

      {/* More menu (phone) */}
      {moreOpen ? (
        <div className="fixed inset-x-0 bottom-14 z-30 rounded-t-xl border-t border-edge bg-surface p-2 shadow-lg md:hidden">
          {nav.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              onClick={() => setMoreOpen(false)}
              className="flex items-center gap-2.5 rounded-md px-3 py-2.5 text-sm font-medium text-foreground hover:bg-surface-muted"
            >
              <Icon name={item.icon} className="h-[18px] w-[18px] text-muted" />
              {item.label}
            </Link>
          ))}
          <button
            type="button"
            onClick={handleSignOut}
            className="mt-1 flex w-full items-center gap-2.5 rounded-md border-t border-edge px-3 py-2.5 text-left text-sm font-medium text-danger hover:bg-danger-soft"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" className="h-[18px] w-[18px]" aria-hidden>
              <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 9V5.25A2.25 2.25 0 0013.5 3h-6a2.25 2.25 0 00-2.25 2.25v13.5A2.25 2.25 0 007.5 21h6a2.25 2.25 0 002.25-2.25V15m3 0l3-3m0 0l-3-3m3 3H9" />
            </svg>
            Sign out
          </button>
        </div>
      ) : null}

      {!isAdmin ? (
        <p className="sr-only">Staff mode: read/operational access only</p>
      ) : null}
    </>
  );
}
