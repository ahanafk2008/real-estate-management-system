-- 00014: Supabase Storage structure.
--
-- PostgreSQL stores only document METADATA (customer_documents /
-- bmr_documents). The binary files live in two PRIVATE buckets; access is
-- issued server-side via signed URLs after an RLS-authorized check. Files are
-- never in Next.js public/ and never publicly listable.
--
-- This migration is written defensively so it is a no-op on plain PostgreSQL
-- instances that do not have the Supabase storage schema.

do $$
begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values
      ('customer-documents', 'customer-documents', false, 5242880,
       array['image/jpeg', 'image/png', 'application/pdf']),
      ('bmr-documents', 'bmr-documents', false, 5242880,
       array['image/jpeg', 'image/png', 'application/pdf'])
    on conflict (id) do nothing;
  end if;
end $$;

do $$
begin
  if to_regclass('storage.objects') is not null then
    create policy "storage objects read staff" on storage.objects
      for select using (public.is_staff());
    create policy "storage objects write admin" on storage.objects
      for insert with check (public.is_admin());
    create policy "storage objects update admin" on storage.objects
      for update using (public.is_admin()) with check (public.is_admin());
    create policy "storage objects delete admin" on storage.objects
      for delete using (public.is_admin());
  end if;
end $$;
