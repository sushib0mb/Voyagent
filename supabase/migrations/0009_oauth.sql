-- connecting an agent by signing in (OAuth) instead of pasting a token (app/api/oauth, app/oauth/authorize).
-- run once after 0008 in the supabase dashboard: SQL Editor -> New query -> paste -> Run. safe to run again.
--
-- the agent (Claude, Cursor, ...) registers itself, sends the user to /oauth/authorize, and trades the code it gets
-- back for an ordinary agent token (0002). until this is run, connecting by sign-in fails with a message pointing
-- at the migrations; pasted tokens keep working

-- ---- clients ----------------------------------------------------------------------------------------------
-- an agent app that registered itself (dynamic client registration). public clients only: no client secret, the
-- code is protected by PKCE instead. its id is the client_id it sends
create table if not exists public.oauth_clients (
    id uuid primary key default gen_random_uuid(),
    name text not null check (char_length(name) between 1 and 100),
    -- where the code may be sent back to; the authorize request must name one of these exactly
    redirect_uris text[] not null check (cardinality(redirect_uris) between 1 and 10),
    created_at timestamptz not null default now()
);

-- ---- codes ------------------------------------------------------------------------------------------------
-- a one-time code from the consent page, good for a few minutes. only its sha-256 hash is stored
create table if not exists public.oauth_codes (
    code_hash text primary key check (char_length(code_hash) = 64),
    client_id uuid not null references public.oauth_clients (id) on delete cascade,
    user_id uuid not null references auth.users (id) on delete cascade,
    redirect_uri text not null,
    -- PKCE: base64url(sha256(code_verifier)); the token request must bring the verifier
    code_challenge text not null check (char_length(code_challenge) = 43),
    expires_at timestamptz not null,
    used_at timestamptz,
    created_at timestamptz not null default now()
);

create index if not exists oauth_codes_expires_idx on public.oauth_codes (expires_at);

-- ---- tokens made by signing in ----------------------------------------------------------------------------
-- the agent token a client was given, so connecting the same app again replaces its old token instead of piling up
alter table public.agent_tokens add column if not exists client_id uuid references public.oauth_clients (id) on delete set null;

-- the server reads and writes these with the secret key (service role), which bypasses row level security. with
-- security on and no policies, nobody else can read or write a row
alter table public.oauth_clients enable row level security;
alter table public.oauth_codes enable row level security;
revoke all on public.oauth_clients from anon, authenticated;
revoke all on public.oauth_codes from anon, authenticated;
