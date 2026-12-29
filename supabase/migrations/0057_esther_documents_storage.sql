-- ============================================================================
-- 0057_esther_documents_storage.sql — the client's document, kept while an
-- Esther estimate waits to be finished ("Save and finish later").
--
-- PRIVATE bucket (no public URL). Only admins + managers — the people who can
-- use the Estimator — may read, upload or delete, and only with a satisfied
-- two-factor session when they have a factor (0052). Objects live at
-- `<proposal id>/<file name>`; the path is kept on
-- proposals.context.esther_pending.file_path. The app deletes the file once
-- Esther has drafted the estimate, or when the waiting estimate is deleted.
-- 4 MB cap, the same as the upload limit (Vercel's request size).
-- ============================================================================

insert into storage.buckets (id, name, public, file_size_limit)
values ('esther-documents', 'esther-documents', false, 4194304)
on conflict (id) do update set public = false, file_size_limit = 4194304;

drop policy if exists "esther documents read" on storage.objects;
create policy "esther documents read" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'esther-documents'
    and current_user_role() in ('admin', 'manager')
    and public.mfa_satisfied()
  );

drop policy if exists "esther documents insert" on storage.objects;
create policy "esther documents insert" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'esther-documents'
    and current_user_role() in ('admin', 'manager')
    and public.mfa_satisfied()
  );

drop policy if exists "esther documents update" on storage.objects;
create policy "esther documents update" on storage.objects
  for update to authenticated
  using (
    bucket_id = 'esther-documents'
    and current_user_role() in ('admin', 'manager')
    and public.mfa_satisfied()
  );

drop policy if exists "esther documents delete" on storage.objects;
create policy "esther documents delete" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'esther-documents'
    and current_user_role() in ('admin', 'manager')
    and public.mfa_satisfied()
  );
