-- 00025: storage policies per user.
--
-- Files are stored under <userId>/<entityId>/<uuid>.<ext> so a single path
-- prefix rules out cross-user access at the storage layer. The download route
-- additionally verifies the metadata row's owner before issuing a signed URL
-- (defense in depth).
--
-- Bucket names are unchanged (customer-documents, bmr-documents,
-- land-registration-documents). The application is updated separately to
-- prefix keys with auth.uid().

do $$
begin
  if to_regclass('storage.objects') is not null then
    -- Drop the old company-wide policies from 00014 and 00017.
    drop policy if exists "storage objects read staff" on storage.objects;
    drop policy if exists "storage objects write admin" on storage.objects;
    drop policy if exists "storage objects update admin" on storage.objects;
    drop policy if exists "storage objects delete admin" on storage.objects;

    -- Read/write only paths under the caller's own user id.
    create policy "storage objects read own" on storage.objects
      for select using (
        bucket_id in ('customer-documents', 'bmr-documents', 'land-registration-documents')
        and (storage.objects.name like (auth.uid()::text || '/%'))
      );
    create policy "storage objects insert own" on storage.objects
      for insert with check (
        bucket_id in ('customer-documents', 'bmr-documents', 'land-registration-documents')
        and (storage.objects.name like (auth.uid()::text || '/%'))
      );
    create policy "storage objects update own" on storage.objects
      for update using (
        bucket_id in ('customer-documents', 'bmr-documents', 'land-registration-documents')
        and (storage.objects.name like (auth.uid()::text || '/%'))
      )
      with check (
        bucket_id in ('customer-documents', 'bmr-documents', 'land-registration-documents')
        and (storage.objects.name like (auth.uid()::text || '/%'))
      );
    create policy "storage objects delete own" on storage.objects
      for delete using (
        bucket_id in ('customer-documents', 'bmr-documents', 'land-registration-documents')
        and (storage.objects.name like (auth.uid()::text || '/%'))
      );
  end if;
end $$;
