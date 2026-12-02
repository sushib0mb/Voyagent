-- settle-up payments: "Sam paid Alex 40" recorded on a trip, so the balances and the payments still to make
-- account for it. run once after 0005 in the supabase dashboard: SQL Editor -> New query -> paste -> Run.
-- safe to run again.
--
-- the server writes it (lib/store.ts, secret key): the owner and members record a payment, the person who received
-- it confirms it from their own account, and whoever recorded it (or the owner) can undo it

create table if not exists public.trip_payments (
    id uuid primary key default gen_random_uuid(),
    trip_id uuid not null references public.trips (id) on delete cascade,
    -- people on the trip's list; a person named on a payment cannot be taken off the list (lib/store.ts checks)
    from_person uuid not null references public.trip_people (id) on delete restrict,
    to_person uuid not null references public.trip_people (id) on delete restrict,
    amount numeric(12, 2) not null check (amount > 0),
    currency text not null check (char_length(currency) between 3 and 3),
    recorded_by uuid references auth.users (id) on delete set null,
    -- set when the person who received it confirms, from their own account
    confirmed_at timestamptz,
    created_at timestamptz not null default now(),
    check (from_person <> to_person)
);

create index if not exists trip_payments_trip_idx on public.trip_payments (trip_id, created_at);

alter table public.trip_payments enable row level security;
drop policy if exists "trip_payments: owner or member reads" on public.trip_payments;
create policy "trip_payments: owner or member reads" on public.trip_payments for select to authenticated
    using (public.is_trip_member(trip_id) or exists (select 1 from public.trips t where t.id = trip_id and t.user_id = (select auth.uid())));

-- the history names payments too
alter table public.trip_activity drop constraint if exists trip_activity_action_check;
alter table public.trip_activity add constraint trip_activity_action_check check (action in (
    'expense_added', 'expense_changed', 'expense_deleted', 'receipt_added', 'receipt_removed',
    'person_added', 'person_renamed', 'person_removed', 'member_joined', 'member_left', 'member_removed',
    'payment_recorded', 'payment_confirmed', 'payment_removed'
));
