-- trips and expenses, each owned by one signed-in user (anonymous sign-ins count as users).
-- run once in the supabase dashboard: SQL Editor -> New query -> paste -> Run. safe to run again.
--
-- row level security is on for both tables: a signed-in user can only see and change their own rows, even
-- with the public (anon / publishable) key. the server uses the secret key, which bypasses these policies,
-- and always filters by user_id itself (lib/store.ts).

-- ---- trips ------------------------------------------------------------------------------------------------
-- a plan is stored as json documents: their shape changes with the app and nothing queries inside them
create table if not exists public.trips (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references auth.users (id) on delete cascade,
    title text not null check (char_length(title) between 1 and 200),
    intake jsonb not null,
    draft jsonb not null,
    evaluation jsonb not null,
    registry jsonb not null,
    -- bumped on every save, so two tabs or an agent and the website cannot silently overwrite each other
    version integer not null default 1,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create index if not exists trips_user_updated_idx on public.trips (user_id, updated_at desc);

alter table public.trips enable row level security;

drop policy if exists "trips: owner reads" on public.trips;
create policy "trips: owner reads" on public.trips for select to authenticated using ((select auth.uid()) = user_id);
drop policy if exists "trips: owner inserts" on public.trips;
create policy "trips: owner inserts" on public.trips for insert to authenticated with check ((select auth.uid()) = user_id);
drop policy if exists "trips: owner updates" on public.trips;
create policy "trips: owner updates" on public.trips for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
drop policy if exists "trips: owner deletes" on public.trips;
create policy "trips: owner deletes" on public.trips for delete to authenticated using ((select auth.uid()) = user_id);

-- ---- expenses ---------------------------------------------------------------------------------------------
-- what was actually spent during a trip, to compare with the plan's estimates
create table if not exists public.expenses (
    id uuid primary key default gen_random_uuid(),
    trip_id uuid not null references public.trips (id) on delete cascade,
    user_id uuid not null references auth.users (id) on delete cascade,
    amount numeric(12, 2) not null check (amount >= 0),
    currency text not null check (char_length(currency) between 3 and 3),
    category text not null default 'other' check (category in ('food', 'transport', 'activity', 'lodging', 'shopping', 'other')),
    note text check (char_length(note) <= 500),
    -- the trip day and stop it belongs to, when known
    day date,
    place_id text,
    -- path of a receipt photo in storage, for later
    receipt_path text,
    spent_at timestamptz not null default now(),
    created_at timestamptz not null default now()
);

create index if not exists expenses_trip_idx on public.expenses (trip_id, spent_at);
create index if not exists expenses_user_idx on public.expenses (user_id);

alter table public.expenses enable row level security;

drop policy if exists "expenses: owner reads" on public.expenses;
create policy "expenses: owner reads" on public.expenses for select to authenticated using ((select auth.uid()) = user_id);
drop policy if exists "expenses: owner inserts" on public.expenses;
-- the trip must be the user's own too, not just the row
create policy "expenses: owner inserts" on public.expenses for insert to authenticated
    with check ((select auth.uid()) = user_id and exists (select 1 from public.trips t where t.id = trip_id and t.user_id = (select auth.uid())));
drop policy if exists "expenses: owner updates" on public.expenses;
create policy "expenses: owner updates" on public.expenses for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
drop policy if exists "expenses: owner deletes" on public.expenses;
create policy "expenses: owner deletes" on public.expenses for delete to authenticated using ((select auth.uid()) = user_id);

-- ---- updated_at -------------------------------------------------------------------------------------------
create or replace function public.touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
    new.updated_at := now();
    return new;
end;
$$;

drop trigger if exists trips_touch_updated_at on public.trips;
create trigger trips_touch_updated_at before update on public.trips for each row execute function public.touch_updated_at();
