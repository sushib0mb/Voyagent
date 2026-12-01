-- shared trips and splitting expenses between the people on a trip. run once after 0003 in the supabase dashboard:
-- SQL Editor -> New query -> paste -> Run. safe to run again.
--
-- the owner shares a trip through an invite link; a signed-in account (not a guest) that opens it becomes a viewer:
-- it can see the plan, the expenses and who owes whom, and change nothing. the server checks this itself (secret
-- key, lib/store.ts); the policies below let a member's own sign-in read the same rows, which is what live updates
-- (Realtime) use

-- ---- members ----------------------------------------------------------------------------------------------
create table if not exists public.trip_members (
    trip_id uuid not null references public.trips (id) on delete cascade,
    user_id uuid not null references auth.users (id) on delete cascade,
    role text not null default 'viewer' check (role in ('viewer')),
    created_at timestamptz not null default now(),
    primary key (trip_id, user_id)
);

create index if not exists trip_members_user_idx on public.trip_members (user_id);

-- whether the signed-in user is a member of a trip. security definer so the policies below can ask it without
-- running into each other's row level security
create or replace function public.is_trip_member(trip uuid) returns boolean
language sql stable security definer set search_path = '' as $$
    select exists (select 1 from public.trip_members m where m.trip_id = trip and m.user_id = (select auth.uid()));
$$;

alter table public.trip_members enable row level security;
drop policy if exists "trip_members: member or owner reads" on public.trip_members;
create policy "trip_members: member or owner reads" on public.trip_members for select to authenticated
    using (user_id = (select auth.uid()) or exists (select 1 from public.trips t where t.id = trip_id and t.user_id = (select auth.uid())));

-- ---- invite links -----------------------------------------------------------------------------------------
-- a link anyone with an account can open to join as a viewer, until it expires or the owner revokes it. only the
-- sha-256 of the token is stored
create table if not exists public.trip_invites (
    id uuid primary key default gen_random_uuid(),
    trip_id uuid not null references public.trips (id) on delete cascade,
    created_by uuid not null references auth.users (id) on delete cascade,
    token_hash text not null unique check (char_length(token_hash) = 64),
    created_at timestamptz not null default now(),
    expires_at timestamptz not null,
    revoked_at timestamptz
);

create index if not exists trip_invites_trip_idx on public.trip_invites (trip_id, created_at desc);

-- only the server reads invites
alter table public.trip_invites enable row level security;

-- ---- people on a trip -------------------------------------------------------------------------------------
-- who expenses are paid by and shared between: members (with an account) and anyone else the owner names
create table if not exists public.trip_people (
    id uuid primary key default gen_random_uuid(),
    trip_id uuid not null references public.trips (id) on delete cascade,
    name text not null check (char_length(name) between 1 and 60),
    user_id uuid references auth.users (id) on delete set null,
    created_at timestamptz not null default now(),
    unique (trip_id, user_id)
);

create index if not exists trip_people_trip_idx on public.trip_people (trip_id, created_at);

alter table public.trip_people enable row level security;
drop policy if exists "trip_people: owner or member reads" on public.trip_people;
create policy "trip_people: owner or member reads" on public.trip_people for select to authenticated
    using (public.is_trip_member(trip_id) or exists (select 1 from public.trips t where t.id = trip_id and t.user_id = (select auth.uid())));

-- ---- expenses: who paid, and who shares it ----------------------------------------------------------------
-- shared_with null means everyone on the trip
alter table public.expenses add column if not exists paid_by uuid references public.trip_people (id) on delete set null;
alter table public.expenses add column if not exists shared_with uuid[];

-- ---- members can read the trip and its expenses -----------------------------------------------------------
drop policy if exists "trips: member reads" on public.trips;
create policy "trips: member reads" on public.trips for select to authenticated using (public.is_trip_member(id));
drop policy if exists "expenses: member reads" on public.expenses;
create policy "expenses: member reads" on public.expenses for select to authenticated using (public.is_trip_member(trip_id));
