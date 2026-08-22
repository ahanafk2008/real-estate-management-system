import type { UserRole } from "@/lib/supabase/types";

export interface NavItem {
  label: string;
  href: string;
  icon: string;
  adminOnly?: boolean;
  children?: { label: string; href: string }[];
}

export const NAV: NavItem[] = [
  { label: "Dashboard", href: "/dashboard", icon: "grid" },
  { label: "Customers", href: "/customers", icon: "users" },
  { label: "BMR Accounts", href: "/bmrs", icon: "account" },
  { label: "Properties", href: "/properties", icon: "map" },
  { label: "Projects", href: "/projects", icon: "building" },
  {
    label: "Financial",
    href: "/financial/payments",
    icon: "money",
    children: [
      { label: "Payments", href: "/financial/payments" },
      { label: "Installments", href: "/financial/installments" },
      { label: "Development Charges", href: "/financial/dev-charges" },
      { label: "Refunds", href: "/financial/refunds" },
      { label: "Settlements", href: "/financial/settlements" },
    ],
  },
  {
    label: "Ownership & Registration",
    href: "/ownership",
    icon: "transfer",
    children: [
      { label: "Ownership Transfers", href: "/ownership/transfers" },
      { label: "Land Registration", href: "/land-registration" },
    ],
  },
  { label: "Documents", href: "/documents", icon: "doc" },
  { label: "Audit Logs", href: "/audit-logs", icon: "clock", adminOnly: true },
  { label: "Trash", href: "/trash", icon: "trash", adminOnly: true },
  { label: "Settings", href: "/settings", icon: "settings", adminOnly: true },
];

export function visibleNav(role: UserRole): NavItem[] {
  return NAV.filter((item) => !item.adminOnly || role === "ADMIN");
}
