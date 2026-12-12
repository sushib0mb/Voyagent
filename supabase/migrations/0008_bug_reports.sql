-- "Report a problem": what visitors send from the link in the site's top bar (app/api/reports, lib/store.ts).
-- run once after 0007 in the supabase dashboard: SQL Editor -> New query -> paste -> Run. safe to run again.
--
-- read the reports in the dashboard: Table Editor -> bug_reports. until this is run, sending a report fails with a
-- message pointing at the migrations; everything else keeps working

create table if not exists public.bug_reports (
    id uuid primary key default gen_random_uuid(),
    created_at timestamptz not null default now(),
    -- the signed-in visitor (a guest counts); kept when the account goes, so the report stays
    user_id uuid references auth.users (id) on delete set null,
    what_happened text not null check (char_length(what_happened) between 1 and 4000),
    expected text check (char_length(expected) <= 2000),
    -- only when they chose to leave one, for a reply
    contact_email text check (char_length(contact_email) <= 320),
    -- the page they were on (path and query only), the trip open there, and the browser
    page text not null check (char_length(page) <= 2000),
    trip_id uuid,
    user_agent text check (char_length(user_agent) <= 1000),
    -- the browser's own clock when they sent it; created_at is the server's
    reported_at timestamptz
);

create index if not exists bug_reports_created_idx on public.bug_reports (created_at desc);

-- the server writes with the secret key (service role), which bypasses row level security. with security on and
-- no policies, nobody else (visitors, signed-in users, the public key) can read or write a row
alter table public.bug_reports enable row level security;
revoke all on public.bug_reports from anon, authenticated;
