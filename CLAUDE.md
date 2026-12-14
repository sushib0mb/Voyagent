# Voyagent

An agentic travel companion built as a university final project (the repo is still named TripPlan).
A Claude agent picks real places, a deterministic scheduler arranges them into days, and a checker validates
the plan against real transit timetables, opening hours, flights and budget. Trips are saved per user.

Graded on novelty, importance, accomplishment and clarity, and on what it adds beyond a plain chatbot.

Next.js 16 + React 19, Supabase (Postgres, auth, row-level security), MapLibre, vitest.

@AGENTS.md

## Architecture

The planning pipeline, in order:

| Step | File | What it does |
|---|---|---|
| Planner | `lib/planner.ts` | The Claude agent loop: finds every sight itself, sends a shortlist, picks restaurants |
| Scheduler | `lib/scheduler.ts` | Deterministic: groups places into days and orders them, using travel times measured between areas; repairs stops that do not fit and fills idle time from spare sights |
| Checker | `lib/checker.ts` | Routes every leg for real and lists errors and warnings |
| Verify | `lib/verify.ts` | Reschedules once with the observed travel times; dropping a stop is the last resort |

- `lib/trip.ts`: `checkSchedule`, the real check right after `schedule_trip`/`edit_trip` and before restaurants (re-arranges once with real times, which then carry into the meal slots and the final build); `buildTrip`, the one way a plan is built from its `TripState` (shortlist, restaurant picks tied to the sights around them, day settings): schedule, fill open meals (`lib/meals.ts`), verify. The state, including the real times the days were arranged with, is saved in `draft.state`; edits rebuild from it (`/api/revise`). The scheduler times every pair of areas with Transitous's batched one-to-many endpoint (`transitDurations`).
- `lib/agent.ts`: the Claude client (`callModel`: a cache breakpoint on the system prompt plus the automatic one on the
  conversation), the shared search tools, `UsageTotals` (tokens and $ per run). Settings: `PLANNER_MODEL` (default
  `claude-opus-5-5`), `PLANNER_EFFORT` (default `low`), `PLANNER_MEALS_MODEL` (off: restaurant picks on a second model,
  `lib/mealAgent.ts`, through a `choose_restaurants` tool). What a plan costs and why: `npm run bench:tokens`, notes in
  `BRANCH_NOTES.md` (Model cost). Keep tool results short: everything sent stays in the conversation for every later turn.
- `lib/rules.ts`: pace, meal windows and travel estimates shared by the scheduler and checker.
- `lib/geo.ts`, `lib/routing.ts`, `lib/hours.ts`, `lib/http.ts`: free map APIs, opening hours, response cache.
- `lib/store.ts` + `app/api/trips`: saved trips. Every save carries a `version`; a stale save gets **409**.
- `lib/auth.ts`: `requireUser` (bearer token checked with Supabase), per-user limits (`admit`, `withUser`), error responses.
- `lib/apiKey.ts`: whose Anthropic key a run uses (the user's own, or the server's unless `REQUIRE_USER_KEY`).
- `lib/supabase/browser.ts` + `lib/account.ts`: guest (anonymous) users, password and Google sign-in, password reset, sign out.
- `lib/limits.ts`: in-memory rate limits, per server process.
- `lib/money.ts`: spending vs. plan, the budget re-plan (`fitBudget`, `leaveOut`) and the after-trip recap. The budget
  is the whole trip: flights (`Intake.flightsCost`), the stay (`Intake.lodgingNight`, else the planner's
  `local_costs.lodging_night` estimate), meals at the planner's prices, sights, getting around and shopping; the stay and
  flights are projected as one sum each (their plan or what was recorded, whichever is more). Categories `food` and
  `flights` need migration 0007; expenses and receipt photos are stored by `lib/store.ts` (private `receipts` bucket, migration 0003).
- `lib/paid.ts` (pure): "I paid" on a stop. `paidPrefill` fills the Money tab's expense form from a stop (the day, the
  place, the planned price for everyone, the trip's currency, activity for a sight or food for a meal, everyone sharing,
  the signed-in payer); `paidAt` finds what was already paid there, so the stop shows "✓ paid 24 USD" linking to it.
  The Plan tab (`Itinerary`'s `PayLink`, on stops with a cost, a free one once its row is picked) and Today (stops under
  way or made) link to the Money tab with `#pay=<date>.<stop index>` or `#expense-<id>`, which `components/Expenses.tsx`
  reads. Everyone the trip is shared with sees it (members add expenses too). `/dev`: "A stop already paid".
- `lib/liveTrip.ts`: keeps an open trip page current (Realtime push plus a light version check).
- `lib/prepare.ts`: the trip's phase (before, during, after) and the tab that follows it (`phaseView`: Prepare before,
  Today during, Wrap up after), the checklist with each plan problem named in the traveler's words (`problemText`), and
  the one next step the trip's head shows on every tab; `store.facts` (`GET /api/trips/[id]?only=facts`) reads what it
  needs without the plan.
- `lib/beforeTrip.ts`: the Prepare tab's before-trip help, from hand-kept tables (no Claude, no network): sights to book
  ahead with a "book by" date, entry rules and practical facts per country, a packing list by season, length and the
  plan's activities. Lines the traveler ticks off are kept in their browser (`components/Prepare.tsx`).
- `lib/devClock.ts`: a pretend "today" and time of day for development (`clockNow`, `requestToday`, `tripNow` for the
  trip's local date and minute), set on `/dev` or from the dev drawer on every page (`components/DevBar.tsx`: a small yellow
  pull tab on the right edge, showing the faked date and time, opens a panel with the pretend date (the trip's days on a
  trip page) and time, a reset to the real ones, a link to `/dev` and, on Prepare/Today, Play the trip; open or folded is
  remembered; it folds on Play the trip or a click elsewhere so it never covers the map, and the player stays); on in development and on Vercel preview deployments
  and in a local production build with `DEV_TOOLS=1` (`devBuild`, from `VERCEL_ENV` and `DEV_TOOLS` in
  `next.config.ts`), never on Vercel's production, where `/dev`, `/demo` and
  `/api/demo` answer 404 (`/demo`, DEMO.md: resets the demo account's trips, signs in, replays a recorded Tokyo plan). Every feature that only shows in some condition
  gets a shortcut under "See a condition" on `/dev`.
- `lib/live.ts` (pure) + `components/TodayLive.tsx`: the live trip on the Today tab: what is happening at a minute
  (`liveView`), the map dot along a leg (`legPosition`), and "Running late" (`replanState`): the stops already made
  stay as they happened (`DaySetting.done`), the rest of today is rebuilt from where the traveler is (`DaySetting.from`
  + `start`) with the free rebuild (`/api/revise`, no Claude), later days held in place; shown as a preview, saved only
  on "Keep". In development and on previews `#play` ("Play the trip") runs a day on a fast clock with a late train, or a
  traveler who leaves late for a ride ("What goes wrong").
- `lib/leaveNow.ts` (pure) + `components/LeaveNow.tsx`: leave-now reminders on Today: when a ride's warning starts,
  "Leave now", and "late" (until the traveler says "On my way", or `LATE_FOR`), and a browser notification at leave-by
  after an opt-in button (kept per browser), only while the page is open: no push server (see `FUTURE_PLANS.md`).
- `components/FlightsCard.tsx`: add or change flights after planning (from Prepare, `#flights`); `/api/revise` with
  `airports: true` finds the airports again (`refreshAirports` in `lib/agent.ts`) before the free rebuild.
- `lib/settle.ts`: each person's balance on a shared trip and the fewest payments that settle it, counting the
  settle-up payments already made (`trip_payments`, migration 0006; `app/api/trips/[id]/payments`): "Mark as paid"
  records one, the person who received it confirms it from their account, whoever recorded it (or the owner) undoes it.
- `lib/closeTrip.ts` (pure): whether a shared trip is settled (`closing`: everyone even after the payments recorded,
  and each one confirmed; derived, never stored, so a later expense opens it again) and the final split as CSV
  (`splitCsv`, built in the browser from the Money tab, BOM and formula-safe cells). Shown on Money, Wrap up, the head's
  next step (`TripFacts.closing`), My trips (`store.settleStates`, trips that are over) and MCP `settle_up`.
- `lib/invites.ts`: invite-link tokens (hash only). Sharing: `access()` / `membership()` in `lib/store.ts`; members add,
  edit and delete expenses, only the owner changes the plan and sharing. History: `trip_activity` (migration 0005).
- `components/SessionSwitch.tsx`: a sign-in arriving in the address is never used for another account without asking.
- `lib/profile.ts` (pure) + `lib/travelerProfile.ts`: what the traveler's own saved trips show (kinds of place removed or
  chosen by the traveler, late starts, slowed days, what they said, places already visited), from `store.profileTrips`,
  no table of its own. Only the traveler's signals count: `ShortlistItem.by: "traveler"` (MCP `add_stop`/`move_to_day`,
  "keep on its day" when running late; never the planner's must-sees) and `TripState.asks` (a typed change on the
  website, the `said` reason on MCP edits; `withAsk`). A new plan's request carries it to the planner as background
  (`app/api/plan`), MCP `start_trip` tells the agent, and `/api/profile` feeds the Profile page's summary (Likes, Skips,
  Habits; words sorted into kinds of thing by `topicsOf`, not quoted) and the full `/account/learned` page
  (`components/TravelerProfile.tsx`).
- `lib/planSession.ts`: the planning tools (schedule, meals, finalize), shared by the planner and MCP.
- `lib/mcp/server.ts` + `app/api/mcp`: the MCP server for the user's own agent; `lib/agentTokens.ts` its tokens.
  `lib/oauth.ts`: connecting an agent by signing in (MCP authorization: OAuth 2.1, PKCE, dynamic client registration;
  migration 0009). Discovery under `app/.well-known/`, `app/api/oauth/{register,token,authorize}`, the consent page
  `/oauth/authorize` (`components/ConnectAgent.tsx`). The token it hands out is an ordinary agent token, one per app
  (reconnecting replaces it), so revoking on the profile disconnects it.
- `lib/hotels.ts` (pure) + `lib/hotelSearch.ts` (server) + `app/api/hotels`: "Choose your base" when no hotel is given: three
  hotels near the plan's sights from the free map search, scored by average transit minutes to them (`transitDurations`);
  picking one rebuilds the plan with `buildTrip` (no Claude). Card: `components/ChooseBase.tsx`; MCP: `hotel_options`, `choose_hotel`.
  On a trip of several cities it is per city (`city`, 0 the first): timed against that city's sights only, a later
  city's pick stored under `HOTEL<k>` (`withHotel(plan, place, k)`), one card with a switch per city without a hotel.
- `lib/cities.ts` (pure) + `lib/legs.ts`: a trip of several cities (`Intake.moreCities`). Each city is planned as
  a one-city trip (its dates, hotel, budget share; the move out is its departure, the move in its arrival) by the
  unchanged scheduler and checker, and the days are joined: the moving day has the morning in one city, the move
  (`Leg.move`) and the evening in the next (`DraftDay.moveAt`). Later cities' places use the ids `CITY<k>`,
  `HOTEL<k>`, `LEAVE<k>`, `REACH<k>`. One time zone per trip (the first city's). A city visited twice (Rome,
  Florence, Rome: the same name, bases under `SAME_CITY_KM` apart; neighbours like San Francisco and Oakland never merge): its sights are shared between them by nights,
  a part of town each, and a rebuild keeps each sight in the stay it was planned in (`splitShortlist` with `previous`);
  `stayLabel` names them ("Rome (second stay)"). A move by train, bus or car gets a station's few minutes, not an
  airport's two hours (`legIntake`'s `arriveBy`/`leaveBy`, `arrivalExitMin`/`departBeforeMin` in `lib/rules.ts`).
- `lib/changes.ts`: what a rebuild moved (sights added, dropped, moved, restaurants swapped), for the MCP tools' replies.
- `lib/intakeQuestions.ts`: the trip questions (one per `Intake` field, enforced by its type): the form's labels and
  choices, MCP `start_trip`'s input schema, its open-question list and the elicitation form all come from here.
- MCP is meant to be the main way to plan and edit: `start_trip` (guided intake: elicitation when the client can,
  otherwise it returns the open questions and refuses to start), then the planning tools; edits (`remove_stop`,
  `move_to_day`, `add_stop`, `set_day`, `budget_options`/`fit_budget`, `hotel_options`/`choose_hotel`) rebuild from
  `draft.state` with `buildTrip` (real transit, no Claude), save with the version check and report what moved.
  Spending: `list_expenses`, `add_expense`, `edit_expense`, `delete_expense` go through the store's expense functions
  (members too); `store.agentUser` names the token's owner in the trip's history. Settling up: `settle_up` (balances and
  the fewest payments, `lib/settle.ts`), `record_payment`, `confirm_payment` (only the person who received it),
  `undo_payment` (whoever recorded it, or the owner) go through the store's payment functions, the same rules as the
  Money tab; recording a payment moves no money.
- Typed revisions are replans around the change: time a change frees must be filled with new sights before meals and
  the final check, unless `edit_trip` says `keep_free_time` (`tooThin` in `lib/planSession.ts`).
- `app/api/plan` streams the planner as newline-delimited JSON; `app/api/check` re-checks an edit for free.

## Pages (`app/`)

`/` landing, `/account` the profile (sign-in, name, email, password, a short "what Voyagent knows about you" with the full page at `/account/learned`, agent tokens and MCP setup, API key; signed out or waiting for an email confirmation it shows only sign-in, a line on what MCP adds, and the API key: `components/ProfileSections.tsx`), `/trips` saved and shared trips, `/trips/new` form,
`/trips/[id]` the trip with tabs Plan, `/prepare` (named Prepare, Today or Wrap up by the trip's phase), `/expenses` (labelled Money) and `/people` (people, invite links, members, then the History; `/history` redirects there), `/join` an invite link (sign-in only),
`/connect` forwards to `/account#connect`, `/dev` sample trips and tools, `/demo` the class demo's switch (not linked); both only in development and on previews.

Shared browser code is in `components/`: `planClient.ts` (calls the API), `useSavedTrips.ts` (autosave),
`TripView.tsx`, `TripMap.tsx`, `Itinerary.tsx`. Styling is deliberately minimal.

## Commands

```bash
npm install
npm test            # vitest, no network needed
npm run dev         # /dev loads sample trips without calling Claude
npx next typegen    # run before tsc: generates the route types
npx tsc --noEmit
npx eslint .
npx next build
npm run bench            # 9 trips through the scheduler and real transit, no Claude; compares with bench/baseline.json
npm run bench:revisions  # 15 scripted revisions, no Claude
npm run bench:tokens     # estimated Claude tokens and $ per plan on the bench trips, no Claude
npm run samples          # rebuilds lib/samples from bench/trips
```

`NOTES.md` holds open problems and planned fixes. `DEPLOY.md` is the deployment guide. `HANDOFF.md` is the latest
handoff: what exists, setup, what was never tested, and what to build next. `FUTURE_PLANS.md` keeps bigger ideas for
later, each with what it builds on and an outline.

## Rules

- **Next.js 16 has breaking changes.** Read the guide in `node_modules/next/dist/docs/` before writing Next code.
  `cacheComponents` is on: read request-time params inside `<Suspense>`.
- **Never print `.env` values.** New settings go in `.env.local.example`.
- Every planning and checking request needs a signed-in user; guests count.
- A user's API key is never stored, logged or sent back by the server.
- **Don't run real Claude plans without the user's OK.** They cost money. Use `/dev` samples and mocked tests.
- **Only `lib/store.ts` talks to the database**, and every query filters by the user.
- **The Supabase secret key only through `lib/supabase/server.ts`** (`server-only`). The browser uses the public key
  for sign-in only.
- Tests live in `tests/`; the Vitest timezone is set to one with daylight saving on purpose.
- Prefer plain explanations. Ask before expensive operations. Restaurant ratings are parked.
- **Claude is never a co-author.** No `Co-Authored-By: Claude` (or any Claude/Anthropic attribution) in commit
  messages or PR bodies, for anyone on the team. `.claude/settings.json` turns Claude Code's attribution off,
  `.githooks/commit-msg` strips such a line (on after `npm install`).

## History

`BRANCH_NOTES.md` records what changed, why, how to test it and what is still open.
