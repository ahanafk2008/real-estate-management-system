import type { UserRole } from "@/lib/supabase/types";

export interface NavItem {
  label: string;
  href: string;
  icon: string;
  adminOnly?: boolean;
  children?: { label: string; href: string }[];
}

export type NavSectionId = "workspace" | "financial" | "ownership" | "records" | "system";

export interface NavSection {
  id: NavSectionId;
  label: string;
  items: NavItem[];
}

const NAV_ITEMS: NavItem[] = [
  { label: "Dashboard", href: "/dashboard", icon: "grid" },
  { label: "Customers", href: "/customers", icon: "users" },
  { label: "BMR Accounts", href: "/bmrs", icon: "account" },
  { label: "Properties", href: "/properties", icon: "map" },
  { label: "Projects", href: "/projects", icon: "building" },
  {
    label: "Payments",
    href: "/financial/payments",
    icon: "money",
  },
  { label: "Installments", href: "/financial/installments", icon: "installments" },
  { label: "Development Charges", href: "/financial/dev-charges", icon: "charges" },
  { label: "Registration Charges", href: "/financial/registration-charges", icon: "charges" },
  { label: "Refunds", href: "/financial/refunds", icon: "refund" },
  { label: "Settlements", href: "/financial/settlements", icon: "settlement" },
  { label: "Land Registration", href: "/land-registration", icon: "land" },
  { label: "Documents", href: "/documents", icon: "doc" },
  { label: "Activity", href: "/activity", icon: "bell", adminOnly: true },
  { label: "Audit Logs", href: "/audit-logs", icon: "clock", adminOnly: true },
  { label: "Trash", href: "/trash", icon: "trash", adminOnly: true },
  { label: "Settings", href: "/settings", icon: "settings" },
];

const SECTIONS: NavSection[] = [
  {
    id: "workspace",
    label: "Workspace",
    items: NAV_ITEMS.filter((i) =>
      ["Dashboard", "Customers", "BMR Accounts", "Properties", "Projects"].includes(i.label)
    ),
  },
  {
    id: "financial",
    label: "Financial",
    items: NAV_ITEMS.filter((i) =>
      ["Payments", "Installments", "Development Charges", "Registration Charges", "Refunds", "Settlements"].includes(i.label)
    ),
  },
  {
    id: "ownership",
    label: "Ownership & Registration",
    items: NAV_ITEMS.filter((i) => ["Land Registration"].includes(i.label)),
  },
  {
    id: "records",
    label: "Records",
    items: NAV_ITEMS.filter((i) =>
      ["Documents", "Activity", "Audit Logs", "Trash"].includes(i.label)
    ),
  },
  {
    id: "system",
    label: "System",
    items: NAV_ITEMS.filter((i) => i.label === "Settings"),
  },
];

export const NAV_SECTIONS: NavSection[] = SECTIONS;

export function visibleNavSections(role: UserRole): NavSection[] {
  return SECTIONS.map((s) => ({
    ...s,
    items: s.items.filter((item) => !item.adminOnly || role === "ADMIN"),
  })).filter((s) => s.items.length > 0);
}

export function visibleNav(role: UserRole): NavItem[] {
  return NAV_ITEMS.filter((item) => !item.adminOnly || role === "ADMIN");
}

export const NAV_LEGACY: NavItem[] = NAV_ITEMS;
