insert into storage.buckets(id,name,public) values ('elevate360','elevate360',false);
create policy elevate360_owner on storage.objects for all to authenticated using (bucket_id='elevate360' and (storage.foldername(name))[1]=(select auth.uid())::text) with check (bucket_id='elevate360' and (storage.foldername(name))[1]=(select auth.uid())::text);
