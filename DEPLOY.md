# Deploying Voyagent

Vercel runs the Next.js app; the existing Supabase project stays as it is. Nothing in the code needs to change
per deployment: the site, the MCP address on the Account page and the sign-in redirects all use the address the
page is opened from.

## What it costs

| Service | Plan | Cost | Limits that matter here |
|---|---|---|---|
| Vercel | Hobby | free | Non-commercial use only (a class project is fine). A function may run at most 5 minutes, so a plan run, a check or an MCP call that takes longer is cut off. |
| Vercel | Pro | $20 per month per member | Functions up to 800 s: raise `maxDuration` in `app/api/{plan,check,revise,mcp}/route.ts` to 800. Only needed if 5 minutes is not enough. |
| Supabase | Free (current) | free | The project pauses after a week with no use (unpause it in the dashboard). 500 MB database, 1 GB file storage, 200 live (Realtime) connections. |
| Anthropic | pay per use | each plan run on the server key costs tokens; the server log prints each run's cost | Set `REQUIRE_USER_KEY=true` so visitors plan with their own key and yours is never spent. MCP agents use their own model, so MCP calls cost you nothing. |
| Map and transit APIs | free public services | free | Shared fair-use limits; responses are cached. |

## Before you start

1. Merge the branches you want live into `main` (Vercel deploys `main` to production; any other branch gets a preview address).
2. Push `main` to GitHub (`sushib0mb/TripPlanner`).
3. Run every file in `supabase/migrations`, in order, in the Supabase SQL Editor (each is safe to run again).

## Steps

1. **Create the Vercel project.** vercel.com → sign in with GitHub → Add New → Project → import `sushib0mb/TripPlanner`. Framework: Next.js (detected). Leave the build settings at their defaults. Don't deploy yet if it offers; add the settings first.
2. **Region.** Project → Settings → Functions → Function Region: pick the one closest to your Supabase project's region (Supabase → Project Settings → General shows it). Every request talks to Supabase, so this saves time on each.
3. **Environment variables.** Project → Settings → Environment Variables, for Production and Preview. Copy the values from your local `.env`; `.env.local.example` explains each.

   | Name | Required | Value |
   |---|---|---|
   | `NEXT_PUBLIC_SUPABASE_URL` | yes | as local |
   | `NEXT_PUBLIC_SUPABASE_ANON_KEY` | yes | as local (the publishable key) |
   | `SUPABASE_SERVICE_ROLE_KEY` | yes | as local (the secret key). Never give it a `NEXT_PUBLIC_` name. |
   | `ANTHROPIC_API_KEY` | only if the server's key may be used | your key |
   | `REQUIRE_USER_KEY` | recommended | `true` |
   | `CACHE_DIR` | recommended | `/tmp/voyagent-cache` |
   | `PLANNER_MODEL`, `PLANNER_EFFORT`, the `*_PER_HOUR` and `*_MAX_CONCURRENT` limits | no | only to change the defaults |

4. **Deploy.** Deployments → Redeploy (or push to `main`). Note the address, e.g. `https://voyagent-chi.vercel.app`. Call it `SITE` below.
5. **Supabase sign-in addresses.** Supabase → Authentication → URL Configuration:
   - Site URL: `SITE`
   - Redirect URLs, keep `http://localhost:3000/account`, `http://localhost:3000/join` and `http://localhost:3000/oauth/authorize`, and add:
     - `SITE/account`
     - `SITE/join` (invite links: Google and the confirmation email come back here)
     - `SITE/oauth/authorize` (connecting an agent: someone who signs in there with Google comes back to the Allow page)
     - for preview deployments (optional): `https://*-<your-vercel-team>.vercel.app/account`
6. **Google sign-in.** Nothing changes in Google Cloud: Google returns to Supabase's own callback, which stays the same. If the OAuth consent screen is still in "Testing", only the test users you listed can sign in with Google; publish it (Google Cloud → Google Auth Platform → Audience → Publish app) for everyone.
7. **Agents.** In Claude, Plugins (left sidebar) → Add → Add custom connector, paste `SITE/api/mcp`, Continue, Add, then Connect and sign in on the page that opens (needs migration 0009). A token from `SITE/account` still works for apps that cannot sign in.

## Checking it

1. Open `SITE`: the landing page loads. `SITE/dev` is a 404 (development only).
2. Open `SITE/trips/new` as a guest and plan a short trip (costs tokens on whichever key is used), or connect Claude Desktop and plan one over MCP (costs nothing on your side).
3. With the trip open in the browser, have the agent remove a stop: the page shows "updated from elsewhere" within a few seconds.
4. Sign in with a password and with Google; both come back to `SITE/account`.

## Limits on Vercel to know

- **Rate limits are per running instance** (`lib/limits.ts` keeps them in memory). Vercel runs several instances under load, so a user can get a little more than the set limit. The real cap on spending is `REQUIRE_USER_KEY=true`.
- **The response cache** lives in `/tmp` of each instance and starts empty after a cold start, so the first plan after a quiet spell is slower.
- **Long runs**: a plan run that passes 5 minutes on Hobby is cut off and the page shows an error. If that happens often, either use Pro (above) or lower `PLANNER_EFFORT`.
