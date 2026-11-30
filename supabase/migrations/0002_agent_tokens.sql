-- connecting your own agent over MCP (/api/mcp). run once after 0001 in the supabase dashboard:
-- SQL Editor -> New query -> paste -> Run. safe to run again.

-- ---- agent tokens -----------------------------------------------------------------------------------------
-- personal tokens a user creates on /connect and pastes into their agent (Claude Code, Claude Desktop, Codex).
-- only a sha-256 hash is stored: the token itself is shown once, when it is created
create table if not exists public.agent_tokens (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references auth.users (id) on delete cascade,
    name text not null check (char_length(name) between 1 and 60),
    token_hash text not null unique check (char_length(token_hash) = 64),
    -- the first characters of the token, so the user can tell their tokens apart
    prefix text not null check (char_length(prefix) <= 16),
    created_at timestamptz not null default now(),
    last_used_at timestamptz,
    revoked_at timestamptz
);

create index if not exists agent_tokens_user_idx on public.agent_tokens (user_id, created_at desc);

-- the server reads and writes this table with the secret key; users may only see their own rows
alter table public.agent_tokens enable row level security;

drop policy if exists "agent_tokens: owner reads" on public.agent_tokens;
create policy "agent_tokens: owner reads" on public.agent_tokens for select to authenticated using ((select auth.uid()) = user_id);

-- ---- planning work in progress ----------------------------------------------------------------------------
-- an agent plans over many tool calls (shortlist, schedule, meal picks); what it has so far is kept on the trip
-- between calls. null when nothing is in progress
alter table public.trips add column if not exists work jsonb;

-- ---- live updates -----------------------------------------------------------------------------------------
-- the website listens for changes to the signed-in user's trips (row level security still applies), so an
-- edit made by an agent shows up on an open trip page
do $$
begin
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'trips') then
        alter publication supabase_realtime add table public.trips;
    end if;
end
$$;
