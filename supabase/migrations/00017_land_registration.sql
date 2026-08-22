-- 00017: land registration module.
--
-- Records a completed land registration (deed) for a client. Each row is
-- bound to a real BMR account through a NOT NULL FK to bmr_accounts.id — the
-- BMR is the primary business identifier, never a free-text number. One deed
-- per registration (deed_number is unique), matching how deeds are issued per
-- plot/unit in practice.
--
-- Legal facts (deed_number, bmr, registration_date, purchaser, seller, plot
-- size, plot size unit, registered_by) are immutable once written; only the
-- uploaded deed document columns and notes may be updated. Land registration
-- records are legal history and can never be physically deleted.

create table public.land_registrations (
  id uuid primary key default gen_random_uuid(),
  deed_number text not null,
  registration_date date not null,
  bmr_id uuid not null references public.bmr_accounts(id) on delete restrict,
  purchaser_name text not null,
  seller_name text not null,
  plot_size numeric(14, 2) not null,
  plot_size_unit text not null,
  document_storage_key text,
  document_file_name text,
  document_file_size bigint,
  document_mime_type text,
  notes text,
  registered_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint land_registrations_deed_number_unique unique (deed_number),
  constraint land_registrations_plot_size_positive check (plot_size > 0),
  constraint land_registrations_deed_number_nonempty check (length(btrim(deed_number)) > 0),
  constraint land_registrations_plot_size_unit_nonempty check (length(btrim(plot_size_unit)) > 0)
);

create index land_registrations_bmr_id_idx on public.land_registrations (bmr_id);
create index land_registrations_registration_date_idx on public.land_registrations (registration_date desc);

-- ---------------------------------------------------------------------------
-- updated_at maintenance (reuses the shared trigger from 00011).
-- ---------------------------------------------------------------------------
create trigger trg_land_registrations_updated_at before update on public.land_registrations
for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Guard: legal facts immutable; document columns and notes are editable so a
-- deed file can be attached/refreshed after the record is created.
-- ---------------------------------------------------------------------------
create or replace function public.land_registrations_guard() returns trigger
language plpgsql as $$
begin
  if new.deed_number is distinct from old.deed_number
     or new.bmr_id is distinct from old.bmr_id
     or new.registration_date is distinct from old.registration_date
     or new.purchaser_name is distinct from old.purchaser_name
     or new.seller_name is distinct from old.seller_name
     or new.plot_size is distinct from old.plot_size
     or new.plot_size_unit is distinct from old.plot_size_unit
     or new.registered_by is distinct from old.registered_by then
    raise exception 'land_registrations: legal facts (deed, BMR, date, parties, plot size, registrar) are immutable after creation';
  end if;
  return new;
end $$;

create trigger trg_land_registrations_guard before update on public.land_registrations
for each row execute function public.land_registrations_guard();

-- ---------------------------------------------------------------------------
-- Land registration records are legal history: DELETE is forbidden.
-- ---------------------------------------------------------------------------
create trigger trg_land_registrations_no_delete before delete on public.land_registrations
for each row execute function public.raise_delete_forbidden();

-- ---------------------------------------------------------------------------
-- RLS: staff read, ADMIN write (matches 00013 policy shape).
-- ---------------------------------------------------------------------------
alter table public.land_registrations enable row level security;

create policy land_registrations_select on public.land_registrations
  for select using (public.is_staff());
create policy land_registrations_insert_admin on public.land_registrations
  for insert with check (public.is_admin());
create policy land_registrations_update_admin on public.land_registrations
  for update using (public.is_admin()) with check (public.is_admin());
create policy land_registrations_delete_admin on public.land_registrations
  for delete using (public.is_admin());

-- Base DML privileges for the `authenticated` role (matches 00016).
grant select, insert, update, delete on public.land_registrations to authenticated;

-- ---------------------------------------------------------------------------
-- Private storage bucket for the deed documents (matches 00014 shape;
-- defensive so it is a no-op on plain PostgreSQL without the storage schema).
-- ---------------------------------------------------------------------------
do $$
begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('land-registration-documents', 'land-registration-documents', false, 5242880,
            array['image/jpeg', 'image/png', 'application/pdf'])
    on conflict (id) do nothing;
  end if;
end $$;
