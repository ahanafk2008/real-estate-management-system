-- 00060: per-user notification preferences.
--
-- Lets each user enable/disable notification categories from the existing
-- taxonomy (NOTIFICATION_TYPES in lib/services/notification.service.ts).
-- Rows are overrides only: a MISSING (user_id, type) row means the category
-- is ENABLED, so existing event producers keep working unchanged and new
-- taxonomy entries default to on.
--
-- SECURITY (mirrors 00030's per-user model for notifications):
--   * RLS: a user selects/inserts/updates ONLY their own rows
--     (user_id = auth.uid()). No delete policy — re-enabling is an UPDATE
--     back to true, keeping the table append/override-only for clients.
--   * The allowlist of valid types stays in the application layer
--     (notification.service.ts), exactly like the notifications table.
--   * Server-side suppression is enforced in the service layer at the single
--     notification-creation choke point (createNotificationForRecipient).
create table public.notification_preferences (
  user_id uuid not null references public.profiles (id) on delete cascade,
  type text not null,
  enabled boolean not null default true,
  updated_at timestamptz not null default now(),
  primary key (user_id, type),
  check (char_length(btrim(type)) > 0)
);

alter table public.notification_preferences enable row level security;

create policy notification_preferences_select_own on public.notification_preferences
  for select using (user_id = auth.uid());
create policy notification_preferences_insert_own on public.notification_preferences
  for insert with check (user_id = auth.uid());
create policy notification_preferences_update_own on public.notification_preferences
  for update using (user_id = auth.uid()) with check (user_id = auth.uid());

grant select, insert, update on public.notification_preferences to authenticated;