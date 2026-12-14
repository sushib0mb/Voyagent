# Voyagent

A city trip planner that checks its plans against public transit timetables and opening hours. Live at
[voyagent-chi.vercel.app](https://voyagent-chi.vercel.app).

![Voyagent's landing page, a photo of Kyoto with the headline "Get to each sight while it's open."](docs/screenshots/landing.webp)

A chatbot will happily write you an itinerary. It reads well, and then on the day the museum is closed on Mondays and
the "10 minute" ride takes 40. Voyagent checks those details before you see the plan.

You tell it where you're going, when and what you like. Claude picks the sights and restaurants. Plain code then sorts
them into days, routes each ride on the city's public transit timetables and tests each stop against its opening hours
and your budget. The trip stays with you after that: a checklist before you leave, a live view on the day, and shared
costs when you get back.

Built by a student team as a final project for CS598.

## A trip from start to finish

The screenshots below follow one sample trip: four days in Tokyo in December.

### 1. Say where and when

![The new trip form with Tokyo, dates, travelers and a hotel near Shinjuku Station](docs/screenshots/new-trip.webp)

The form asks for the city, dates, travelers and where you're staying. More fields cover flights, budget, pace and
interests. You can leave the hotel empty and ask for help, and Voyagent suggests three hotels ranked by average transit
time to your sights. If you'd rather talk to your own AI assistant, it can ask the same questions over MCP (see
[below](#use-it-from-your-own-ai-assistant)).

### 2. Get a plan you can follow

![Day 2 of the Tokyo plan: a timetable of stops with arrival times, transit lines and leave times, beside a map of the day's route](docs/screenshots/plan.webp)

Each day reads like a train timetable. You see when you arrive, how long you stay, how you get there, which line to take
and when to leave. Lunch and dinner sit near where you'll be at that hour. The map draws the day's route in the day's
colour.

Changing the plan is free. Remove a stop, move one to another day, start a day late or cut the plan down to a smaller
budget, and Voyagent rebuilds the days with real transit times. None of these calls Claude again.

### 3. Get ready before you go

![The Prepare tab: a to-do list with booking deadlines and entry rules for Japan, and a packing list for cool weather](docs/screenshots/prepare.webp)

Before the trip, the Prepare tab lists what's still open:

- Sights to book ahead, with a book-by date counted back from the day you visit
- Entry rules for the country
- A packing list built from the season, the trip's length and what's in the plan

You tick lines off as you go. Settled items drop to the bottom.

### 4. Follow it on the day

![The Today tab at 11:30 on day 2: where you are now, the next stop with a leave-by time, the day's timeline and a map zoomed to the current walk](docs/screenshots/today.webp)

During the trip the same tab becomes **Today**. It shows where you should be now, where you go next and when to leave.
The map follows the current leg. Stops you've already made are greyed out and ticked.

<table>
<tr>
<td width="62%">

![The re-plan preview: the rest of today delayed by 30 minutes, with each stop's new time next to the old one, and Keep or Discard buttons](docs/screenshots/running-late.webp)

</td>
<td>

**Running late?** Pick how far behind you are and press *Re-plan the rest of today*. Voyagent rebuilds the afternoon
from where you are. The stops you already made stay as they happened.

You see each change next to its old time before anything is saved. In this example it swapped two stops, so Tokyo
Skytree moved from 13:51 to 15:38. Keep it or discard it.

</td>
</tr>
</table>

<table>
<tr>
<td width="36%">

![The Today tab on a phone: the day heading, the map and the next stop](docs/screenshots/today-phone.webp)

</td>
<td>

**On a phone** the map comes first, sized to the screen, with the next stop and leave-by time right under it.

</td>
</tr>
</table>

### 5. Split the costs

![The Money tab: spent, budget and projected total, spending by day, and a settle-up box showing Sam pays the trip owner 40 USD](docs/screenshots/money.webp)

Invite the people you travel with by link. Anyone on the trip can log what they spend and attach a receipt photo. The
Money tab tracks spending against the plan and projects where you'll end up. It also works out who owes whom, with the
fewest payments that settle it. "Mark as paid" records a payment, and the person who received it confirms it. After
the trip you get a recap of spending against the budget, day by day.

### 6. Keep your trips

![My trips as a departures board: departure date, destination, length and status](docs/screenshots/my-trips-list.webp)

My trips lists your plans like a departures board, with the trip under way marked in yellow. Switch to cards for a
photo of each city.

![My trips as photo cards](docs/screenshots/my-trips-cards.webp)

You can start as a guest and sign in later to keep your trips. Sign-in works with a password or Google.

## How a plan is made

Claude only does the part that needs judgement: picking places. The rest is plain code, so edits can be rebuilt for free
without asking Claude again.

```mermaid
flowchart LR
    A["Your request<br/>city, dates, interests"] --> B["Pick<br/>Claude searches the map<br/>and the web for sights"]
    B --> C["Arrange<br/>code groups places into days<br/>by real transit time"]
    C --> D["Meals<br/>restaurants near<br/>each meal slot"]
    D --> E["Check<br/>each ride routed on timetables,<br/>each stop against opening hours"]
    E --> F["Verify<br/>re-arrange once with<br/>the real travel times"]
    F --> G["Your plan"]
    G -. "edits, budget cuts,<br/>running late" .-> C
```

| Step | File | What happens |
|---|---|---|
| Pick | `lib/planner.ts` | The Claude agent searches OpenStreetMap and the web for sights that fit the request and sends a shortlist. |
| Arrange | `lib/scheduler.ts` | No model here. It measures transit time between areas with Transitous, groups the places into days and orders each day. It repairs stops that don't fit and fills idle time from spare sights. |
| Meals | `lib/meals.ts` | The agent picks restaurants near the sights around each meal slot. Code fills any slot left open. |
| Check | `lib/checker.ts` | Routes each leg for real and lists problems: closed on arrival, a missed flight, over budget. |
| Verify | `lib/verify.ts` | Rearranges once with the travel times the checker saw. Dropping a stop is the last resort. |

`lib/trip.ts` builds each plan the same way (`buildTrip`). The trip's inputs are saved with it, so edits, the budget
re-plan, the hotel choice and "Running late" all rebuild from them without Claude.

**Does the check matter?** `eval/` runs 20 trip requests two ways. One way asks Claude for an itinerary with no tools,
like a chatbot. The other uses Voyagent's planner. The same checker scores both. See [eval/README.md](eval/README.md).

## Use it from your own AI assistant

Voyagent runs an MCP server, so Claude Desktop, Claude Code or another MCP client can plan and edit trips and track
spending. Changes show up on the open trip page within a few seconds.

Add the server address to your AI app and sign in when it asks. There is no key to copy:

- **Claude**: click **Plugins** in the left sidebar, open the **Add** menu, choose **Add custom connector**, paste
  `https://voyagent-chi.vercel.app/api/mcp`, Continue, Add, then **Connect** and sign in. Claude connects from
  Anthropic's servers, so it needs the deployed address, not `localhost`.
- **Claude Code**: run the command below, then `/mcp` and Authenticate.

```bash
claude mcp add --transport http voyagent https://voyagent-chi.vercel.app/api/mcp
```

The app opens a Voyagent page where you sign in and click Allow (OAuth with PKCE, `lib/oauth.ts`). Each connected app
shows on the Profile page, where revoking it disconnects it. For an app that cannot sign in, the Profile page can still
make a token to paste, sent as `Authorization: Bearer <token>`.

Then ask something like *"Plan me four days in Tokyo in December, I like museums and food"* or *"Move the Skytree to
day 3"* or *"I paid 80 dollars for tickets for both of us"*.

| Group | Tools |
|---|---|
| Start and plan | `start_trip`, `find_place`, `search_places`, `schedule_trip`, `choose_meals`, `finalize_trip` |
| Read | `list_trips`, `get_trip`, `check_trip` |
| Edit | `remove_stop`, `move_to_day`, `add_stop`, `set_day`, `budget_options`, `fit_budget`, `hotel_options`, `choose_hotel` |
| Spending | `list_expenses`, `add_expense`, `edit_expense`, `delete_expense` |
| Settling up | `settle_up`, `record_payment`, `confirm_payment`, `undo_payment` |

`start_trip` asks the same questions as the website's form, through a form in the client when it supports one. It won't
start until each one has an answer. The edit tools rebuild the days with real transit, save with a version check and
report what moved. Recording a payment moves no money. It only marks a debt as paid.

## Built with

| Part | What we used |
|---|---|
| App | Next.js 16 (App Router), React 19, TypeScript |
| Data and sign-in | Supabase: Postgres with row-level security, guest, password and Google sign-in, Realtime for live updates, storage for receipt photos |
| Planner | Claude through `@anthropic-ai/sdk` |
| Agent access | `@modelcontextprotocol/sdk` |
| Maps | MapLibre GL with OpenFreeMap tiles |
| Places and routes | OpenStreetMap Nominatim for places, Transitous for transit, the FOSSGIS OSRM servers for walking and driving, the `opening_hours` library for opening hours |
| Tests | vitest |

The map, place and transit services are free public services, so a plan costs only the Claude tokens.

## Run it yourself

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

3. Run each file in `supabase/migrations` in order (`0001` to `0010`) in the Supabase SQL Editor. Each is safe to run
   again. `0008_bug_reports.sql` adds the `bug_reports` table behind the "Report a problem" link in the top bar;
   only the secret key can read it, so read the reports in the Supabase dashboard (Table Editor, `bug_reports`).
   `0009_oauth.sql` adds the tables for connecting an agent by signing in.
   `0010_guest_cleanup.sql` deletes guest accounts unused for 30 days, on the 1st and 16th of each month (pg_cron).
4. In Supabase, under Authentication and then URL Configuration, add `http://localhost:3000/account`,
   `http://localhost:3000/join` and `http://localhost:3000/oauth/authorize` to the redirect URLs.
5. Start it.

   ```bash
   npm run dev
   ```

Open `http://localhost:3000/dev` to load a sample trip (Tokyo, Bangkok or Boston) without calling Claude. The
screenshots above came from the Tokyo sample. A real plan run costs Anthropic tokens.

In development a yellow Developer tools box on the Prepare tab sets a pretend date and time, so you can see a trip
before, during and after it. "Play the trip" runs a day on a fast clock with a late train, for demos.

[DEPLOY.md](DEPLOY.md) covers deploying to Vercel.

## Tests and benchmarks

```bash
npm test                   # vitest, 237 tests, no network
npx next typegen           # route types, run before tsc
npx tsc --noEmit
npx eslint .
npx next build
npm run bench              # 9 trips through the scheduler and real transit, compared with bench/baseline.json
npm run bench:revisions    # 15 scripted edits
npm run eval -- --dry-run  # the chatbot comparison with a mocked model, free
```

The tests run in a time zone with daylight saving on purpose, so date bugs show up. `bench` and `bench:revisions` call
the public transit service but not Claude.

## Project layout

| Path | What is in it |
|---|---|
| `app/` | Pages and API routes. `app/api/plan` streams the planner, `app/api/revise` rebuilds edits, `app/api/mcp` is the MCP server |
| `components/` | Browser code: the trip view, map, itinerary, the Prepare and Today tabs, the Money tab |
| `lib/` | Planning, scheduling, checking, money, sharing and the database layer. Only `lib/store.ts` talks to the database |
| `lib/mcp/` | MCP tools and their instructions |
| `supabase/migrations/` | Database tables and row-level security |
| `tests/` | vitest tests |
| `bench/`, `eval/` | Benchmarks and the chatbot comparison |
| `docs/screenshots/` | The images in this README |

`CLAUDE.md` has a longer map of the code. `HANDOFF.md` lists what was never tested end to end and what to build next.

## Known limits

- Transit times come from published timetables. Voyagent doesn't see live delays, so "Running late" starts when you
  say you're behind.
- The public map and transit services allow about one request a second. Responses are cached, but the first plan for a
  new city takes a few minutes.
- Entry rules, tipping, plugs and packing advice come from tables we keep by hand. They can go out of date, and the app
  says to check official sources.
- Rate limits live in memory, per server instance, so on Vercel a user can go a little over them.

## Credits

Map data © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors. Map tiles by
[OpenFreeMap](https://openfreemap.org). Transit routing by [Transitous](https://transitous.org). Landing photos from
[Unsplash](https://unsplash.com). Plans made with [Claude](https://www.anthropic.com).
