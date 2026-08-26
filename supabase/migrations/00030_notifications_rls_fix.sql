-- 00030: align the notifications policy with the per-user model.
--
-- 00018's "is_admin()" predicate no longer maps to "every user is the
-- admin of their own data"; it was the company-wide admin check. Replace
-- it with the per-user rule that fits the personal-ERP model:
--   * A user can read and update only their own notifications
--     (recipient_id = auth.uid()).
--   * A user can create notifications for themselves (e.g. via tooling).
--   * Cross-user notification creation by the application is no longer
--     needed because every user is the only person in their ERP; the
--     recipient IS the authenticated user. Service-role flows (if any are
--     ever added) bypass RLS entirely.

drop policy if exists notifications_insert_admin on public.notifications;
drop policy if exists notifications_select_own on public.notifications;
drop policy if exists notifications_update_own on public.notifications;

create policy notifications_select_own on public.notifications
  for select using (recipient_id = auth.uid());
create policy notifications_insert_own on public.notifications
  for insert with check (recipient_id = auth.uid());
create policy notifications_update_own on public.notifications
  for update using (recipient_id = auth.uid()) with check (recipient_id = auth.uid());
