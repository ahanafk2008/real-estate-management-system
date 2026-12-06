-- ============================================================================
-- 00080: land_registrations — deed-field authorization guard (Part 2.5, narrow).
--
-- Enforces the approved deed-authorization rule at the DATABASE layer so a
-- direct PostgREST UPDATE cannot bypass the application-level ADMIN check
-- (app/api/land-registrations/documents/upload/route.ts + requireAdmin() +
-- attachDocument()).
--
-- Business rules (unchanged elsewhere, enforced here for UPDATE only):
--   * STAFF and ADMIN may ATTACH a deed to an authorized same-company
--     registration when document_storage_key IS NULL
--     (NULL -> non-NULL storage key).
--   * STAFF cannot REPLACE an existing deed, clear/detach it, or touch its
--     associated file metadata on its own. Any deed-column change other than
--     the single NULL -> non-NULL attach is denied for non-ADMIN sessions.
--   * STAFF cannot change deed metadata while the key remains NULL
--     (no inconsistent metadata-only updates).
--   * ADMIN may attach or replace a deed (any deed-field transition) when the
--     existing row-level security permits the UPDATE.
--
-- Non-goals (explicitly preserved):
--   * Company authorization stays with the existing RLS policies
--     (land_registrations_select_own / _insert_own / _update_own /
--     _delete_admin). This trigger NEVER authorizes a row: it only DENIES
--     deed-field transitions by role. A cross-company UPDATE is still rejected
--     by RLS before/around this trigger, never granted by it.
--   * Legal-registration facts stay immutable via trg_land_registrations_guard;
--     company_id/owner_id immutability, the no-delete rule
--     (trg_land_registrations_no_delete), the full-payment INSERT guard,
--     updated_at maintenance (set_updated_at) and the deferred audit trigger
--     are untouched and keep firing.
--   * Ordinary STAFF notes-only edits keep working: when none of the four
--     deed columns changes, this trigger returns NEW immediately and every
--     other guard decides exactly as before.
--   * Storage policies, document-metadata policies (customer_documents /
--     bmr_documents), the key format, the upload/download routes and the
--     cleanup strategy are untouched in this stage.
--
-- Deed columns covered (all of them, consistently):
--   document_storage_key, document_file_name, document_file_size,
--   document_mime_type.
-- ============================================================================

create or replace function public.land_registrations_deed_guard() returns trigger
language plpgsql
set search_path = pg_catalog, public as $$
begin
  -- No deed-field change: notes-only (or legal-fact / system-column) UPDATE.
  -- Return immediately so existing guards keep their exact behaviour.
  if new.document_storage_key is not distinct from old.document_storage_key
     and new.document_file_name is not distinct from old.document_file_name
     and new.document_file_size is not distinct from old.document_file_size
     and new.document_mime_type is not distinct from old.document_mime_type then
    return new;
  end if;

  -- Trusted infrastructure (superuser / BYPASSRLS / table owner: migrations,
  -- seeds, service_role, SQL editor) keeps its pre-existing ability to stage
  -- or repair rows. Mirrors the 00067/00070 guard convention. Authenticated
  -- PostgREST sessions are never trusted infrastructure, so this branch never
  -- opens a direct-write hole for STAFF or ADMIN.
  if public.is_trusted_infra(tg_relid) then
    return new;
  end if;

  -- ADMIN may attach or replace when RLS permits. RLS (owner-or-company
  -- UPDATE policy) still decides *which* rows are reachable; this branch only
  -- lifts the role gate, never the company boundary.
  if public.is_company_admin() then
    return new;
  end if;

  -- STAFF (any other authenticated member): the ONLY permitted deed-field
  -- transition is the first attach, NULL -> non-NULL storage key, on a row
  -- the caller is already authorized to update (RLS). Everything else —
  -- replace (non-NULL -> different non-NULL), clear/detach (non-NULL ->
  -- NULL), metadata-only edits with the key unchanged (whether the key is
  -- NULL or already attached), or any inconsistent combination — is denied.
  if old.document_storage_key is null and new.document_storage_key is not null then
    return new;
  end if;

  raise exception 'land_registrations: deed document changes other than the first attach (NULL -> attached) are reserved for ADMIN';
end $$;

drop trigger if exists trg_land_registrations_deed_guard on public.land_registrations;
create trigger trg_land_registrations_deed_guard
  before update on public.land_registrations
  for each row execute function public.land_registrations_deed_guard();
