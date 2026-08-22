-- 00010: audit_logs, deleted_records.
--
-- audit_logs: immutable trail of who did what, when, and the old/new values
-- for every important change. Written inside the same transaction as the
-- operation it records, so audit can never be out of sync with the money
-- movement.
create table public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid references public.profiles (id) on delete restrict,
  action text not null,
  entity_type text not null,
  entity_id uuid not null,
  summary text,
  old_values jsonb,
  new_values jsonb,
  created_at timestamptz not null default now()
);

alter table public.audit_logs enable row level security;

create index idx_audit_entity on public.audit_logs (entity_type, entity_id);
create index idx_audit_created on public.audit_logs (created_at);
create index idx_audit_action on public.audit_logs (action);

-- deleted_records: registry of every soft-deleted row (90-day recovery window).
-- Financial tables NEVER use this mechanism — they use cancellation/reversal/
-- refund instead. Purge is handled by a database job over purge_after.
create table public.deleted_records (
  id uuid primary key default gen_random_uuid(),
  entity_type text not null,
  entity_id uuid not null,
  restore_payload jsonb,
  deleted_at timestamptz not null default now(),
  deleted_by uuid references public.profiles (id),
  purge_after timestamptz not null default (now() + interval '90 days'),
  purged_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.deleted_records enable row level security;

create index idx_trash_purge on public.deleted_records (purge_after);
create index idx_trash_entity on public.deleted_records (entity_type, entity_id);
