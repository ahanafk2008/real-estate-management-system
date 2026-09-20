import type { UserRole } from "@/lib/supabase/types";

/**
 * Application-layer operation capabilities (Batch 4W).
 *
 * The DATABASE is the authority and this module never replaces it:
 *
 *  - Class A — NORMAL company operations run through RPCs gated by
 *    `public.require_company_member()` (migration 00070) plus company-scoped
 *    RLS (00068/00070). Both roles are company members, so both may perform
 *    them: create/edit customers, create/link BMRs, edit operational BMR
 *    data, create/edit properties and projects, record/edit payments, edit
 *    installment schedules and charges, early settlement, financial
 *    corrections, land-registration creation.
 *  - Class B — DESTRUCTIVE / ADMINISTRATIVE operations keep
 *    `public.require_admin()` (00070 header §2), `is_company_admin()` DELETE
 *    policies and the lifecycle/deleted_at guards: delete, cancel, refund,
 *    reverse, void, bounce, purge trash, restore destructive records, folder
 *    document writes, the company activity feed, the audit log, data export
 *    and role/company administration.
 *
 * This module mirrors that classification for the product layer so that
 * pages, server components and client controls can never contradict the
 * backend. It is intentionally pure (no `server-only` import) so that client
 * components can use the same source of truth as server pages.
 */
export interface Capabilities {
  /** Class A — normal company operations (STAFF + ADMIN). */
  readonly normalOperations: boolean;
  /** Class B — delete / cancel / refund / reverse / void / bounce / restore / purge. */
  readonly destructiveOperations: boolean;
  /** ADMIN surfaces — company activity feed, audit log, trash, export, promotion. */
  readonly administration: boolean;
}

const MEMBER_CAPABILITIES: Capabilities = Object.freeze({
  normalOperations: true,
  destructiveOperations: false,
  administration: false,
});

const ADMIN_CAPABILITIES: Capabilities = Object.freeze({
  normalOperations: true,
  destructiveOperations: true,
  administration: true,
});

/**
 * Capabilities for a session role. Both STAFF and ADMIN are company members of
 * the shared company dataset; only ADMIN additionally holds the destructive and
 * administrative surfaces.
 */
export function capabilitiesFor(role: UserRole): Capabilities {
  return role === "ADMIN" ? ADMIN_CAPABILITIES : MEMBER_CAPABILITIES;
}

/** Class A predicate — true for every company member (STAFF and ADMIN). */
export function canPerformNormalOperations(role: UserRole): boolean {
  return capabilitiesFor(role).normalOperations;
}

/** Class B predicate — destructive controls are ADMIN-only. */
export function canPerformDestructiveOperations(role: UserRole): boolean {
  return capabilitiesFor(role).destructiveOperations;
}

/** Administrative surfaces (activity feed, audit log, trash, export). */
export function canAccessAdministration(role: UserRole): boolean {
  return capabilitiesFor(role).administration;
}