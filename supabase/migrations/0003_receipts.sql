-- receipt photos for expenses, and expenses shared between travelers (the table itself is in 0001). run once
-- after 0002 in the supabase dashboard: SQL Editor -> New query -> paste -> Run. safe to run again.
--
-- the photos live in a private storage bucket, one folder per user: <user id>/<trip id>/<file>. the app uploads
-- and reads them on the server (lib/store.ts, secret key) and hands the browser short-lived signed links. the
-- policies below are the second lock: with the public key, a signed-in user can only touch their own folder

-- ---- the bucket -------------------------------------------------------------------------------------------
-- private, images only, at most 5 MB each (the page shrinks photos before upload, so most are far smaller)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('receipts', 'receipts', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
    set public = excluded.public, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- ---- per-user access --------------------------------------------------------------------------------------
drop policy if exists "receipts: owner reads" on storage.objects;
create policy "receipts: owner reads" on storage.objects for select to authenticated
    using (bucket_id = 'receipts' and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists "receipts: owner uploads" on storage.objects;
create policy "receipts: owner uploads" on storage.objects for insert to authenticated
    with check (bucket_id = 'receipts' and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists "receipts: owner updates" on storage.objects;
create policy "receipts: owner updates" on storage.objects for update to authenticated
    using (bucket_id = 'receipts' and (storage.foldername(name))[1] = (select auth.uid())::text)
    with check (bucket_id = 'receipts' and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists "receipts: owner deletes" on storage.objects;
create policy "receipts: owner deletes" on storage.objects for delete to authenticated
    using (bucket_id = 'receipts' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- ---- expenses: listing a trip's spending by day -----------------------------------------------------------
create index if not exists expenses_trip_day_idx on public.expenses (trip_id, day);

-- ---- expenses: shared between travelers, and no food ------------------------------------------------------
-- how many of the trip's travelers share an expense (1: one person paid for themselves)
alter table public.expenses add column if not exists split_count smallint not null default 1;
alter table public.expenses drop constraint if exists expenses_split_count_check;
alter table public.expenses add constraint expenses_split_count_check check (split_count between 1 and 100);

-- food is no longer tracked (meal prices are only the planner's estimates): earlier food expenses become other
update public.expenses set category = 'other' where category = 'food';
alter table public.expenses alter column category set default 'other';
alter table public.expenses drop constraint if exists expenses_category_check;
alter table public.expenses add constraint expenses_category_check check (category in ('transport', 'activity', 'lodging', 'shopping', 'other'));
