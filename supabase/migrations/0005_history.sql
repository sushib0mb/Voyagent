-- a trip's history: who added, changed or deleted expenses, and who joined or left. run once after 0004 in the
-- supabase dashboard: SQL Editor -> New query -> paste -> Run. safe to run again.
--
-- the server writes it (lib/store.ts, secret key) as each change is made; the owner and members read it on the
-- trip's History tab. members may now add and remove expenses too; the server checks that, as before

create table if not exists public.trip_activity (
    id uuid primary key default gen_random_uuid(),
    trip_id uuid not null references public.trips (id) on delete cascade,
    -- who did it, and the name they went by then (kept if their account is deleted)
    actor uuid references auth.users (id) on delete set null,
    actor_name text not null check (char_length(actor_name) <= 80),
    action text not null check (action in (
        'expense_added', 'expense_changed', 'expense_deleted', 'receipt_added', 'receipt_removed',
        'person_added', 'person_renamed', 'person_removed', 'member_joined', 'member_left', 'member_removed'
    )),
    summary text not null check (char_length(summary) <= 300),
    -- the expense before and after, for a later undo
    details jsonb not null default '{}'::jsonb,
    created_at timestamptz not null default now()
);

create index if not exists trip_activity_trip_idx on public.trip_activity (trip_id, created_at desc);

alter table public.trip_activity enable row level security;
drop policy if exists "trip_activity: owner or member reads" on public.trip_activity;
create policy "trip_activity: owner or member reads" on public.trip_activity for select to authenticated
    using (public.is_trip_member(trip_id) or exists (select 1 from public.trips t where t.id = trip_id and t.user_id = (select auth.uid())));
