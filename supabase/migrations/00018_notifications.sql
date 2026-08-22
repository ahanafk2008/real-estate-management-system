-- 00018: in-app notifications.
--
-- A per-user notification inbox. Rows are appended by trusted server-side code
-- (admin session or service role) when approved business rules define trigger
-- events; recipients manage only their own read state.
--
-- Design notes:
--   * type is intentionally free text (non-empty) rather than an enum: the
--     event taxonomy and timing rules are pending client approval, and text
--     avoids a migration every time the set changes. The application layer
--     validates types against its configured allowlist.
--   * link_path stores the app route of the relevant existing page
--     (e.g. /bmrs/<id>), so the UI never has to guess navigation targets.
--   * entity_type/entity_id optionally reference the source row for auditing.
--   * read_at IS NULL means unread; marking read is a recipient-only UPDATE.
--   * no DELETE policy: the inbox is append-only for clients; cleanup is a
--     trusted-server concern (service role bypasses RLS).
--   * recipient FK cascades so a hypothetically removed profile cannot orphan
--     notifications (profiles are otherwise never deleted).
create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  recipient_id uuid not null references public.profiles (id) on delete cascade,
  type text not null,
  title text not null,
  message text not null,
  link_path text,
  entity_type text,
  entity_id uuid,
  read_at timestamptz,
  metadata jsonb,
  created_at timestamptz not null default now(),
  check (char_length(btrim(type)) > 0),
  check (char_length(btrim(title)) > 0),
  check (char_length(btrim(message)) > 0),
  check (link_path is null or link_path like '/%')
);

-- Listing is newest-first per recipient; unread badge counts the partial index.
create index idx_notifications_recipient_created on public.notifications (recipient_id, created_at desc);
create index idx_notifications_recipient_unread on public.notifications (recipient_id) where read_at is null;

alter table public.notifications enable row level security;

-- Recipients see (and mark read) ONLY their own rows. Inserts are admin-gated
-- like every other table (00013): notifications are produced by trusted flows,
-- never authored ad hoc by staff through the API.
create policy notifications_select_own on public.notifications
  for select using (recipient_id = auth.uid() and public.is_staff());
create policy notifications_insert_admin on public.notifications
  for insert with check (public.is_admin());
create policy notifications_update_own on public.notifications
  for update using (recipient_id = auth.uid()) with check (recipient_id = auth.uid());

grant select, insert, update on public.notifications to authenticated;

-- Realtime: stream inserts/updates to connected recipients. Defensive so the
-- migration stays a no-op on plain PostgreSQL without Supabase's publication;
-- ignored if the table was already added.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin
      alter publication supabase_realtime add table public.notifications;
    exception when duplicate_object then
      null;
    end;
  end if;
end $$;
