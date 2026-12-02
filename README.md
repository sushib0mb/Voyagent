# Voyagent

Voyagent plans a city trip day by day and checks that you can follow the plan. You give it your dates, flights,
hotel and interests. A Claude agent picks the sights and restaurants. A scheduler arranges them into days, and a
checker routes each ride on public transit timetables and tests each stop against its opening hours and your budget.
The trip is saved to your account, and you can share it, track spending in it and follow it live on the day.

Live at **[voyagent.vercel.app](https://voyagent.vercel.app)**. Built as a final project for CS598.

## What you can do with it

**Plan a trip.** Fill in the form at `/trips/new` or ask your own AI assistant over MCP. The plan streams in as the
agent works. Each day lists its stops with the walk, bus or train between them, lunch and dinner near where you are,
and the time you need to leave.

**Change it without starting over.** Remove a stop, move one to another day, add one, start a day late or end it
early, or cut the plan to fit a lower budget. These edits rebuild the days with real transit times and don't call
Claude again, so they are free. If you didn't give a hotel, Voyagent suggests three, ranked by average transit time to
your sights.

**Get ready.** Before the trip, the Prepare tab lists what is still open. It names the sights to book ahead with a
book-by date, the entry rules for the country and a packing list for the season and the plan. You tick lines off as
you go.

**Follow it on the day.** During the trip the same tab becomes Today: a timeline of the day, a map that follows the
current leg, and when to leave for the next stop. If you fall behind, "Running late" rebuilds the rest of today from
where you are. The stops you already made stay as they happened, and the new version is a preview until you keep it.

**Share costs.** Invite people with a link. Anyone on the trip can log expenses and attach receipt photos. The Money
tab compares spending with the plan, shows each person's balance and lists the fewest payments that settle it. After
the trip it adds a recap of spending against the budget, day by day.

**Use your own agent.** Voyagent runs an MCP server, so Claude Desktop, Claude Code or another MCP client can plan,
edit and track spending on your trips. Changes show up on the open trip page within seconds.

## How a plan is made

| Step | File | What happens |
|---|---|---|
| Pick | `lib/planner.ts` | The Claude agent searches OpenStreetMap and the web for sights that fit the request and sends a shortlist. |
| Arrange | `lib/scheduler.ts` | Plain code with no model in it. It measures transit time between areas with Transitous, groups the places into days and orders each day. Stops that don't fit get repaired, and idle time gets filled from spare sights. |
| Meals | `lib/meals.ts` | The agent picks restaurants near the sights around each meal slot, and code fills any slot left open. |
| Check | `lib/checker.ts` | Routes each leg for real and lists errors and warnings: closed on arrival, missed flight, over budget. |
| Verify | `lib/verify.ts` | Rearranges once with the travel times the checker observed. Dropping a stop is the last resort. |

`lib/trip.ts` holds the one way a plan gets built (`buildTrip`). The inputs are saved with the trip, so later edits,
the budget re-plan, the hotel choice and "Running late" rebuild from them without Claude.

A chatbot can write an itinerary that reads well and fails on the day: a museum closed on Mondays, a 40-minute ride
squeezed into 10. The checker catches those because it uses the same timetables and opening hours a traveler would
meet. `eval/` compares both approaches on 20 trip requests with the same referee (see
[eval/README.md](eval/README.md)).

## MCP tools

Create a token on the Account page, which also shows the setup block for Claude Code, Claude Desktop and Codex. For
Claude Code:

```bash
claude mcp add --transport http voyagent https://voyagent.vercel.app/api/mcp --header "Authorization: Bearer <token>"
```

| Group | Tools |
|---|---|
| Start and plan | `start_trip`, `find_place`, `search_places`, `schedule_trip`, `choose_meals`, `finalize_trip` |
| Read | `list_trips`, `get_trip`, `check_trip` |
| Edit | `remove_stop`, `move_to_day`, `add_stop`, `set_day`, `budget_options`, `fit_budget`, `hotel_options`, `choose_hotel` |
| Spending | `list_expenses`, `add_expense`, `edit_expense`, `delete_expense` |
| Settling up | `settle_up`, `record_payment`, `confirm_payment`, `undo_payment` |

`start_trip` asks the same questions as the website's form, through an elicitation form when the client supports one.
It won't start until each one is answered. The edit tools rebuild the days with real transit, save with a version
check and report what moved. Recording a payment moves no money; it only marks a debt as paid.

## Built with

- Next.js 16 (App Router) and React 19, TypeScript
- Supabase for Postgres, sign-in (guest, password, Google) and row-level security, plus Realtime for live updates
- Claude through `@anthropic-ai/sdk` for the planner
- `@modelcontextprotocol/sdk` for the MCP server
- MapLibre GL for maps
- Free map services: OpenStreetMap Nominatim for places, Transitous for transit routing, the FOSSGIS OSRM servers for
  walking and driving, the `opening_hours` library to read opening hours
- vitest for tests

## Running it locally

You need Node.js 20 or newer and a Supabase project.

1. Install. This also turns on the shared git hook in `.githooks`.

   ```bash
   npm install
   ```

2. Copy `.env.local.example` to `.env.local` and fill it in.

   | Name | Needed | What it is |
   |---|---|---|
   | `NEXT_PUBLIC_SUPABASE_URL` | yes | Your Supabase project's address |
   | `NEXT_PUBLIC_SUPABASE_ANON_KEY` | yes | The publishable key, used by the browser for sign-in only |
   | `SUPABASE_SERVICE_ROLE_KEY` | yes | The secret key, read only by `lib/supabase/server.ts` |
   | `ANTHROPIC_API_KEY` | no | Lets the server pay for plans. Without it, each user enters their own key on the Account page |
   | `REQUIRE_USER_KEY` | no | `true` makes plans run only on the user's own key |
   | `PLANNER_MODEL`, `PLANNER_EFFORT` | no | Default `claude-opus-5-5` at `low` effort |
   | `CACHE_DIR` | no | Where API responses are cached |
   | `PLAN_RUNS_PER_HOUR` and the other `*_PER_HOUR`, `*_MAX_CONCURRENT` limits | no | Per-user rate limits, see `lib/limits.ts` |

3. Run each file in `supabase/migrations` in order (`0001` to `0006`) in the Supabase SQL Editor. Each is safe to run
   again.
4. In Supabase, under Authentication and then URL Configuration, add `http://localhost:3000/account` and
   `http://localhost:3000/join` to the redirect URLs.
5. Start it.

   ```bash
   npm run dev
   ```

Open `http://localhost:3000/dev` to load sample trips without calling Claude. A real plan run costs Anthropic tokens.
In development a yellow Developer tools box on the Prepare tab sets a pretend date and time, so you can see a trip
before, during and after it, and "Play the trip" runs a day on a fast clock with a late train.

[DEPLOY.md](DEPLOY.md) covers deploying to Vercel.

## Tests and benchmarks

```bash
npm test                 # vitest, 237 tests, no network
npx next typegen         # route types, run before tsc
npx tsc --noEmit
npx eslint .
npx next build
npm run bench            # 9 trips through the scheduler and real transit, compared with bench/baseline.json
npm run bench:revisions  # 15 scripted edits
npm run eval -- --dry-run  # the chatbot comparison with a mocked model, free
```

The tests run in a time zone with daylight saving on purpose, so date bugs show up. `bench` and `bench:revisions` call
the public transit API but not Claude.

## Project layout

| Path | What is in it |
|---|---|
| `app/` | Pages and API routes. `app/api/plan` streams the planner, `app/api/revise` rebuilds edits, `app/api/mcp` is the MCP server |
| `components/` | Browser code: the trip view, map, itinerary, Prepare and Today tabs, Money tab |
| `lib/` | Planning, scheduling, checking, money, sharing and the database layer. Only `lib/store.ts` talks to the database |
| `lib/mcp/` | MCP tools and their instructions |
| `supabase/migrations/` | Database tables and row-level security |
| `tests/` | vitest tests |
| `bench/`, `eval/` | Benchmarks and the chatbot comparison |

`CLAUDE.md` has a longer map of the code. `HANDOFF.md` lists what was never tested end to end and what to build
next.

## Known limits

- Rate limits live in memory, per server instance, so on Vercel a user can go a little over them.
- The public map and transit services allow about one request a second. Responses are cached, but a first plan for a
  new city takes a few minutes.
- Entry rules, tipping, plugs and packing advice come from tables kept by hand. They can go out of date, and the page
  says to check official sites.
- Transit times come from published timetables. Voyagent doesn't see live delays, so "Running late" starts when you
  report one.

## Credits

Map data © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors. Transit routing by
[Transitous](https://transitous.org). Landing photos from [Unsplash](https://unsplash.com).
