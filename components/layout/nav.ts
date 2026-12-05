import type { UserRole } from "@/lib/supabase/types";
import type { Messages } from "@/lib/i18n/catalog";

// Section/item labels are catalog keys, resolved through the locale context in
// AppShell. Identifiers (hrefs, icon names) are never localized.
export type NavLabelKey = keyof Messages["nav"]["items"];
export type NavSectionKey = keyof Messages["nav"]["sections"];

export interface NavItem {
  labelKey: NavLabelKey;
  href: string;
  icon: string;
  adminOnly?: boolean;
  children?: { labelKey: NavLabelKey; href: string }[];
}

export type NavSectionId = "workspace" | "financial" | "ownership" | "records" | "system";

export interface NavSection {
  id: NavSectionId;
  labelKey: NavSectionKey;
  items: NavItem[];
}

const NAV_ITEMS: NavItem[] = [
  { labelKey: "dashboard", href: "/dashboard", icon: "grid" },
  { labelKey: "customers", href: "/customers", icon: "users" },
  { labelKey: "bmrs", href: "/bmrs", icon: "account" },
  { labelKey: "properties", href: "/properties", icon: "map" },
  { labelKey: "projects", href: "/projects", icon: "building" },
  {
    labelKey: "payments",
    href: "/financial/payments",
    icon: "money",
  },
  { labelKey: "installments", href: "/financial/installments", icon: "installments" },
  { labelKey: "devCharges", href: "/financial/dev-charges", icon: "charges" },
  { labelKey: "registrationCharges", href: "/financial/registration-charges", icon: "charges" },
  { labelKey: "refunds", href: "/financial/refunds", icon: "refund" },
  { labelKey: "settlements", href: "/financial/settlements", icon: "settlement" },
  { labelKey: "landRegistration", href: "/land-registration", icon: "land" },
  { labelKey: "documents", href: "/documents", icon: "doc" },
  { labelKey: "activity", href: "/activity", icon: "bell", adminOnly: true },
  { labelKey: "auditLogs", href: "/audit-logs", icon: "clock", adminOnly: true },
  { labelKey: "trash", href: "/trash", icon: "trash", adminOnly: true },
  { labelKey: "settings", href: "/settings", icon: "settings" },
];

const SECTION_HREFS: Record<NavSectionId, string[]> = {
  workspace: ["/dashboard", "/customers", "/bmrs", "/properties", "/projects"],
  financial: [
    "/financial/payments",
    "/financial/installments",
    "/financial/dev-charges",
    "/financial/registration-charges",
    "/financial/refunds",
    "/financial/settlements",
  ],
  ownership: ["/land-registration"],
  records: ["/documents", "/activity", "/audit-logs", "/trash"],
  system: ["/settings"],
};

const SECTIONS: NavSection[] = [
  { id: "workspace", labelKey: "workspace", items: NAV_ITEMS.filter((i) => SECTION_HREFS.workspace.includes(i.href)) },
  { id: "financial", labelKey: "financial", items: NAV_ITEMS.filter((i) => SECTION_HREFS.financial.includes(i.href)) },
  { id: "ownership", labelKey: "ownership", items: NAV_ITEMS.filter((i) => SECTION_HREFS.ownership.includes(i.href)) },
  { id: "records", labelKey: "records", items: NAV_ITEMS.filter((i) => SECTION_HREFS.records.includes(i.href)) },
  { id: "system", labelKey: "system", items: NAV_ITEMS.filter((i) => SECTION_HREFS.system.includes(i.href)) },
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
