-- Private bucket for files managed by the authenticated server.
-- No client grants are needed when the server uses Supabase S3 credentials.
insert into storage.buckets (id, name, public)
values ('xr-training', 'xr-training', false)
on conflict (id) do update set public = false;
-- Keep this backend-managed bucket private even if another bucket has a broad
-- permissive policy. The S3 server credential performs privileged operations.
drop policy if exists xr_training_server_only on storage.objects;
create policy xr_training_server_only on storage.objects
as restrictive for all to anon, authenticated
using (bucket_id <> 'xr-training')
with check (bucket_id <> 'xr-training');

