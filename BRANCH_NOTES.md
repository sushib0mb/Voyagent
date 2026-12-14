# Guest accounts cleaned up every 15 days (main)

**Why.** Every browser that needs a sign-in gets a guest (anonymous) account, and Supabase never deletes them: they
pile up for good and count toward the plan's monthly active users.

**How.** `supabase/migrations/0010_guest_cleanup.sql`: `public.delete_stale_guests()` deletes guests over 30 days old
with no trip changed in the last 30 days (their trips, expenses and tokens go with them; accounts with an email are
never touched), and a pg_cron job, `delete-stale-guests`, runs it at 04:00 UTC on the 1st and 16th of each month.
Only the job may call the function: execute is revoked from `anon` and `authenticated`, so the API cannot reach it.

**To deploy.** Run the migration in the SQL Editor. To check: `select * from cron.job;` lists the job,
`select * from cron.job_run_details order by start_time desc limit 5;` its runs, and
`select public.delete_stale_guests();` runs it now and returns how many guests it deleted.

# Connecting an agent by signing in (main)

**Why.** Adding Voyagent to an AI app meant making a token on the profile and pasting it into a command, a JSON config
(Claude Desktop, which also needed Node.js for `mcp-remote`) or a TOML file plus an environment variable. Now the app
only needs the address `SITE/api/mcp`: it opens a Voyagent page, the user signs in and clicks Allow.

**How.** The MCP authorization flow (OAuth 2.1, PKCE, dynamic client registration), `lib/oauth.ts`. `/api/mcp`'s 401
names `/.well-known/oauth-protected-resource/api/mcp`; that names this site as the authorization server, whose
`/.well-known/oauth-authorization-server` lists `/api/oauth/register`, `/oauth/authorize` (`components/ConnectAgent.tsx`)
and `/api/oauth/token`. The token handed out is an ordinary agent token named after the app, one per app (connecting
again revokes its old one), so `requireAgent`, the limits and revoking on the profile are unchanged. No refresh
tokens: the token does not expire until revoked. Codes last 5 minutes, work once, and need the PKCE verifier.

**To deploy.** Run `supabase/migrations/0009_oauth.sql`, and add `SITE/oauth/authorize` to Supabase's redirect URLs
(DEPLOY.md step 5) so a Google sign-in on the Allow page comes back to it.

**Tested.** `tests/oauth.test.ts`: the whole flow ending in a token `/api/mcp` accepts; wrong verifier, reused,
expired and misdirected codes; reconnecting replaces the token; unknown apps and unregistered addresses never
redirect. By hand on the dev server against the real Supabase project (0009 run): a test client registered, the
consent page signed in and allowed, the code traded for a token, `/api/mcp` answered `initialize`, `tools/list` and
`list_trips` with it, a reused code was refused, and revoking it on the profile removed it. **Not yet tested:** Claude
itself, which connects from Anthropic's servers and so needs the deployed site. Claude's docs prefer its own client
id document (CIMD) over registration; it also offers registration (DCR), which this supports.

The profile's steps for Claude follow its current menu: Plugins in the left sidebar, Add, Add custom connector.

# A city visited twice, and train moves between cities (main)

**Why.** On Rome → Florence → Rome, every sight went to whichever Rome base was a few hundred metres nearer: the first
stay (3 nights) got one sight and the second (2 nights) five, and each stay's hotel help timed against that lopsided
split. The hotel tools could not name the second Rome stay either ("Rome" meant the first). Separately, a train move
between cities was planned as a flight: be at Roma Termini two hours early, 45 minutes to leave Florence's station.

**Found in a full check afterwards (fixed).**
- `sameCity` first went by distance alone, so San Francisco → Oakland (13 km) would have pooled both cities' sights.
  It now needs the same name too (test in `tests/repeatCity.test.ts`).
- The traveler profile (`lib/profile.ts`) filed every sight of a trip of several cities under the first city, so a
  later trip to Florence was not told about Florence sights already seen, and a trip to Rome was told about them.
  Each sight is now filed under its own city (`splitDraft`), and a new trip hears about all of its cities.
- Prepare's packing note gave Rome's April weather twice on Rome → Florence → Rome; a city and month is said once.

**Day tabs and the map's places, by day.**
- The Plan tab's day index and the map's day switch stay one row: past a week (`COMPACT_DAYS`) each day is its
  number over its date (the map's cells narrower), and a row still too wide scrolls sideways, the chosen day kept in view.
- One day on the map shows only the hotels and airports or stations of the stays that day is in (`buildMapData`: each
  leg's ends tell the stay; `LEAVE<k>` is the city left, `REACH<k>` the city reached). On Rome → Florence → Rome the
  first Rome days show the first hotel, the airport and Roma Termini; the move days both cities; the last days the
  second stay's hotel, never the first's. All days, and a one-city trip, show everything as before.

**Checked by hand (dev server, real transit).** Tokyo's Plan, Prepare, Money and People tabs (no change for one city);
Rome → Florence → Rome on Prepare (hotel lines per stay, five book-ahead sights, entry to Italy once) and on Today on
day 6, the move back to Rome: the Florence morning, the train, the day ending at the second stay's hotel, and a
"Running late" re-plan that kept the move and rebuilt the Rome afternoon.

**What changed.**
- `lib/cities.ts`: stays with the same city name and bases under `SAME_CITY_KM` (50 km) apart are one city
  (`sameCity`); neighbouring cities with different names (San Francisco and Oakland) never merge. Its sights are ordered around
  the city's middle and cut into runs by each stay's nights (`shareOut`), so each stay gets a part of town; a sight
  pinned to a day, a restaurant, and a `together` group (one unit) are respected. A rebuild keeps each sight in the
  stay it was planned in (`splitShortlist(..., previous)`, passed by `scheduleCities`).
- `stayLabel` ("Rome (first stay)", "Rome (second stay)") on the card's switch, the checklist and the hotel tools;
  `staysNamed` reads "Rome (second stay)" or "Rome 2" in MCP `city`; plain "Rome" means its first stay with no hotel
  yet, as does `choose_hotel`'s default for a hotel in Rome.
- `lib/rules.ts`: `arrivalExitMin` / `departBeforeMin` by how a city is reached and left (`legIntake` sets
  `arriveBy` / `leaveBy`): a flight 45 and 120 minutes, a train 10 and 15, a bus 5 and 15, a drive none.
- Card: switching city while a search runs now searches the new city; the later cities' base is called the city
  centre. The planner and MCP `start_trip` are told how a repeated city is shared.
- `/dev`: "Load Rome → Florence → Rome" and "Rome → Florence → Rome without a hotel" (`bench/repeatCitySample.ts`,
  free map data and real transit, no Claude): 0 errors with real transit (it had 2 missed-train errors and dropped
  Galleria Borghese before the buffers were fixed).

**Test.** `npm test` (`tests/repeatCity.test.ts`). `/dev` "Rome → Florence → Rome without a hotel": the card's
switch has Rome (first stay), Florence, Rome (second stay); pick a hotel for the second stay and day 7 ends there.

# Hotel help and the other features on trips of several cities (main)

**Why.** "Choose your base" was hidden on a trip of several cities and MCP `hotel_options` refused it, yet the
Prepare checklist and the head's next step still linked to it, so the link went nowhere. Measured over the whole trip
it could not work anyway: the middle of the Las Vegas and San Francisco sights is in the desert, so the search found
no hotels and the Flamingo scored 721 minutes. Other features only read the first city.

**What changed.**
- Hotels per city: `hotelOptions(..., { city })` splits the draft (`splitDraft`) and times one city's hotels against
  its own sights and dates (`stayIntake`); `withHotel(plan, place, k)` names a later city's hotel in `moreCities[k-1]`
  and stores the place under `HOTEL<k>`, so its moves fall back to it too; `hotelHelp` goes off once every city has
  one. `citiesWithoutHotel`, `cityStays`, `cityHotelName` in `lib/hotels.ts`; `bookingLink(place, intake, k)` uses
  that city's dates.
- The card shows for every city without a hotel, with a switch per city; results are kept per city.
- MCP: `hotel_options` and `choose_hotel` take `city` (a name; default the first city without a hotel, or for
  `choose_hotel` the city nearest the hotel). `start_trip` and `finalize_trip` offer the hotel help per city.
- Prepare: "Choose where to stay in San Francisco" lists each city's hotel (`TripFacts.stays`); during the trip,
  today's city. Before-trip help adds entry rules and good-to-know for each further country, and each later city's
  weather in the packing note.
- Today: the leave-now reminder's "back to the hotel" is the hotel of the city the day ends in (`hotelOn`).
- `/dev`: "Las Vegas → San Francisco without a hotel" clears every city's hotel.

**Still left out.** One time zone per trip (the first city's), and the planner's one estimate of a typical night.

**Test.** `npm test` (`tests/multiCityHotels.test.ts`, the new cases in `tests/prepare.test.ts`). `/dev` "Las Vegas →
San Francisco without a hotel": the Plan tab's card has a Las Vegas / San Francisco switch, three hotels each.

# Several cities in one trip (claude/multi-city)

**Why.** A real trip (Las Vegas, then a flight to San Francisco) could not be planned: a trip had one destination,
one hotel and one time zone.

**What changed.** `Intake.moreCities` lists the cities after the first, each with its nights, hotel, nightly price
and the move from the city before (flight, train, bus or drive; the airport or station and local times; its price).
`nights` stays the whole trip; the first city gets what the later ones leave. `lib/cities.ts` (pure) cuts a trip
into one-city trips: each city's own dates, hotel and budget share, with the move out as its departure and the move
in as its arrival. `lib/legs.ts` runs the unchanged scheduler and checker once per city (`schedule` and
`evaluatePlan` hand a multi-city trip to it) and joins the results: the moving day has the morning in one city, the
move as a leg on the traveler's times (`Leg.move`), and the evening in the next (`DraftDay.moveAt` marks the cut,
`Draft.hotels` the later hotels). Every sight goes to its nearest city. The budget counts each city's nights at its
own price and the moves with the flights; the over-budget check runs once for the whole trip. The places of the
cities are found when the trip starts under fixed ids (`CITY<k>`, `HOTEL<k>`, `LEAVE<k>`, `REACH<k>`;
`prepareCities` in `lib/agent.ts`); an airport the trip already uses is not looked up again, and a failed lookup falls
back to the hotel. MCP `start_trip` takes `more_cities` (optional: left out, one city) and refuses cities whose
nights or times do not fit; `find_place` takes `city`; the planner's `geocode` takes `near_place_id`. The form has a
"More cities" section. The Plan page shows the ride to the airport, the move and the arrival as rows on a moving
day; the map shows every city's hotel and airports. The trip is named "Las Vegas → San Francisco". The store keeps
`moreCities` (it was stripped before).

**Left out.** "Choose your base" (hotel help) is for one-city trips only (hidden, and MCP `hotel_options` refuses).
The trip has one time zone, the first city's: right for cities in the same zone, but Today, leave-now and the dates
would use the first city's clock across zones. Before-trip help reads the first city's country. The planner's
estimate of a typical night is one figure for every city. On the map the move is drawn as a straight dashed line.

**Test.** `npm test` (`tests/cities.test.ts`). `/dev` "Load Las Vegas → San Francisco" (built by
`npx tsx bench/multiCitySample.ts` with the free map data and real transit, no Claude): day 3 shows the Flamingo,
Harry Reid airport, the 13:00 flight, SFO, Union Square, then Golden Gate Bridge. `/trips/new` "More cities": add a
city and give it all the nights to see the form refuse.

# The budget is the whole trip (main)

**Why.** A budget that left out food, the stay and flights did not match what a traveler means by "the budget".

**What changed.** Every category counts: flights, lodging, transport, sights, food, shopping, other (`lib/money.ts`,
no `outsideBudget` any more). The plan expects meals at the planner's prices, the stay at the traveler's nightly
price (`Intake.lodgingNight`) or else the planner's estimate of a typical night (`local_costs.lodging_night`, a new
required field of `schedule_trip`), and the flights at the traveler's figure (`Intake.flightsCost`, none until known).
The checker, the scheduler's budget trim (which no longer strips sights when the stay and flights alone take the budget),
`withBudget` and the over-budget note all count the same things (`fixedCosts`, `overBudgetText`). The stay and the
flights are projected as one sum each, their plan or what was recorded, whichever is more, so a hotel paid up front
is not counted twice. The form's Budget section and MCP `start_trip` say the budget is everything and ask the two
prices (null for "not known yet"; the flights only when flying). Old trips: the stay shows as "planned once you record
it". Migration 0007 now also allows the `flights` category.

**Test.** `npm test` (312). `/trips/new`: the Budget section, then add an airport to see the flights' price. A
saved trip's Money tab: Flights and Lodging rows, Food planned at the meals' prices.

# Food is back, and "I paid" belongs to its stop (main)

**Why.** "I paid" on a meal saved it as "other", which counted against a budget that says meals are outside it, and
the link was a small underlined word that wrapped onto its own line, so it was hard to tell which stop it was for.

**What changed.** Food is an expense category again, shown on Money (its own colour in the pie, a row in the table, a
figure in the recap, in the split) but outside the budget like lodging (`outsideBudget` in `lib/money.ts`); a meal
paid for is food (`lib/paid.ts`). Database: `supabase/migrations/0007_food.sql` widens the category check; until it
runs, a food expense is refused with a 503 naming the file (`dbError` in `lib/store.ts`). "I paid" is an outlined
pill on the stop's price line ("30 USD (I paid)"), filled on hover, green once paid, and names the stop in its
title and aria-label.

**Test.** `npm test` (310). Plan tab: a restaurant with a price shows "I paid" next to it; it opens Money with
category Food. Run 0007 before saving one.

# Model cost: what each plan costs in Claude tokens, and cuts to it (branch `claude/model-cost-db03c8`)

Cut from `main` at e13af5a. No database change. **No Claude call was made**: the numbers below come from the real
planning tools on the bench trips plus a model of Claude's own side of a run (`npm run bench:tokens`).

**Where the money goes, before.** One new plan (3 nights, Opus 5.5 at low effort) is about 9 turns. Everything sent
once stays in the conversation: it is written to the prompt cache once (1.25x the input price) and read back on every
later turn (0.1x). Per plan, about 40k tokens written, 140-150k read from the cache, 5-6k output and 6 web searches:

| Part | Tokens | Share of the cost |
|---|---|---|
| Web search results (6 searches, ~3k each, assumed) and their fee ($0.01 each) | 18k written | ~40% |
| Tools and system prompt (written each run) | 4.4k | ~6% |
| Search results, schedule reports, meal candidates | 12-14k written | ~20% |
| Output: thinking, searches, the shortlist resent in full each round | 5-6k | ~25% |
| Cache reads across turns | 140-150k | ~8% |

**Cuts**, cheapest first. Default settings (no setting changed):

| Cut | Where |
|---|---|
| The system prompt has its own cache breakpoint, so tools and system (4.5k tokens, the same for every trip) are read from the cache by a run that starts within 5 minutes of another, instead of written again. The top-level breakpoint still caches the conversation turn by turn. | `lib/agent.ts` (`callModel`) |
| After the first `schedule_trip`, the planner improves the shortlist with `edit_trip`, sending only what changes, instead of resending the whole shortlist (output tokens are 5x input). | `lib/planner.ts` (step 3, tool text), `lib/planSession.ts` (`THIN`) |
| Restaurants near each meal slot are looked up and listed only once meals can be chosen; before, every round of a too-short shortlist listed them again. | `lib/planSession.ts` (`reschedule`) |
| Meal candidates and sights near free time are listed without coordinates (they show the distance), 5 candidates per slot instead of 6. `search_places` shows the planner 12 results, not 20. The trip request is compact JSON. | `lib/agent.ts` (`placeLine`, `SEARCH_LIMIT`), `lib/planSession.ts`, `lib/planner.ts` (`firstMessage`) |
| At most 4 web searches per plan instead of 6 (one per area). | `lib/planner.ts` (`WEB_SEARCHES`) |
| `MAX_TURNS` 40 to 24: a plan takes 8-10 turns and the tool limits stop it well before; this only ends a run that keeps searching. | `lib/planner.ts` |
| The run's cost line includes the web search fee. | `lib/agent.ts` (`UsageTotals.cost`) |

Behind a setting, off by default:

| Setting | What it does | Where |
|---|---|---|
| `PLANNER_MEALS_MODEL` (e.g. `claude-haiku-5-5`) | Restaurant picks move to a helper on that model. The planner gets a `choose_restaurants` tool instead of `web_search` and `choose_meals`; the helper gets a short brief (the traveler's food wishes and the meal slots), searches the web, and picks through the same session, so its picks are checked exactly like the planner's. Web search results never enter the planner's conversation. Slots it leaves open are filled by the app at `finalize_trip`. No refusal fallback is sent to models that have none (Haiku). | `lib/mealAgent.ts`, `lib/planner.ts` (`promptFor`, `toolsFor`) |
| `PLANNER_MODEL` | Already existed: the planner's main model, default `claude-opus-5-5`. Not changed. | `lib/agent.ts`, `.env.local.example` |

**Before and after, per new plan** (`npm run bench:tokens`; before = `main` at e13af5a measured the same way):

| Trip | Before | After (defaults) | After, `PLANNER_MEALS_MODEL=claude-haiku-5-5` |
|---|---|---|---|
| Bangkok | 179k in (40k written), 4.9k out, $0.39 | 141k in (30k written), 4.3k out, $0.30 | 87k in, 3.6k out, $0.17 + helper $0.04 = $0.21 |
| Boston | 191k in (41k written), 6.2k out, $0.42 | 142k in (29k written), 4.7k out, $0.30 | 90k in, 4.0k out, $0.18 + helper $0.04 = $0.22 |
| Tokyo | 186k in (40k written), 5.0k out, $0.39 | 138k in (28k written), 4.2k out, $0.29 | 86k in, 3.5k out, $0.16 + helper $0.04 = $0.20 |

About **25% less** with the defaults, about **half** with the Haiku helper. A second run within 5 minutes of another
saves about $0.02 more (the shared prefix is read, not written).

**Method.** `bench/tokens.ts` runs the planning tools for real on `bench/trips` (map and transit lookups, cached in
`.cache`, free), so every schedule report, meal list and final check is the real text. Claude's side is modelled from
the system prompt: one geocode per shortlisted sight plus a third, 3 `search_places`, two search turns, shortlist
rounds that add sights near the free time until the days are full, the first candidate picked for every meal, 300
thinking tokens per turn at low effort, every allowed web search used, each adding 3k tokens (the real size is not
known; dynamic filtering keeps it down). Tokens are characters / 3.3. Prices: Opus 5.5 $4 in, $20 out, $5 cache write,
$0.20 cache read per million; Haiku 5.5 $0.10 / $0.50; $0.01 per web search. Before = `--resend-shortlist` on the old
code (6 web searches, 20 search results, coordinates, candidates while thin). The absolute numbers are an estimate;
the comparison is the point. A real run's log ends with `run total (...)` and, with the helper, `restaurant helper (...)`.

**Tests:** `tests/modelCost.test.ts` (9): restaurants listed only once meals can be chosen, without coordinates, and a
new plan grown with `edit_trip`; coordinates kept in search results; the `search_places` cap; the cache breakpoints and
fallbacks in the request; web search fees in the cost; the helper off by default, refusing while the trip is thin
without calling the model, and its picks checked through the session (stand-in client, no request to Anthropic).
`npm test` (269), `tsc`, `eslint`.

**Open:**
- **The evidence run** decides whether the quality holds: fewer web searches, 12 search results, `edit_trip` rounds,
  and above all `PLANNER_MEALS_MODEL=claude-haiku-5-5` and a cheaper `PLANNER_MODEL`. It calls Claude: the owner's OK
  first. Estimated at $0.20-0.42 per plan depending on the setting, so 10 plans for each of 3 settings is about $10.
- Revisions were not measured; they use the same loop and the same cuts, and start with the current trip instead of
  the searches.
- The MCP server's replies are unchanged except that `placeLine` is shared (same text as before).

---
# Close the trip: settled, and the split as CSV (branch `claude/close-trip-d352a4`)

Cut from `main` at e13af5a. No database change (no new migration). Nothing here calls Claude.

| Area | Change | Where |
|---|---|---|
| Settled | `closing()`: **none** (fewer than two people, or nothing shared), **open** (a payment still to make, or an expense with no payer), **waiting** (even, but a recorded payment is not confirmed by whoever received it), **settled**. Derived from people, expenses and payments every time, never stored: an expense added, changed or removed after settling makes it open again, with the new payments to make. Payments in another currency neither count nor hold it open. | `lib/closeTrip.ts`, `tests/closeTrip.test.ts` |
| Where it shows | Money: heading "Settled" and a green line, or the waiting line. Wrap up's settle-up item ("Settle up: 2 payments to confirm", "Say who paid for 1 expense", "The trip is settled") and the head's next step ("Settled: download the final split"), both linking to `#settle-up` on Money (`TripFacts.closing` from `store.facts`). My trips: "Over · settled" / "Over · not settled" on trips that are over (`store.settleStates`: three batched reads for all of them in `GET /api/trips`; left out if more than 5000 expenses). MCP `settle_up`: a first `status:` line. | `components/Expenses.tsx`, `lib/prepare.ts`, `lib/store.ts`, `app/api/trips/route.ts`, `app/trips/page.tsx`, `lib/mcp/server.ts` |
| Download the split (CSV) | On Money under the settle-up, built in the browser (no route: the page already holds only what the viewer may read): the status, every expense (date, what, category, amount, currency, paid by, shared by), each person's paid, share, sent, received and balance, the payments with "confirmed DATE" or "waiting for X to confirm", and "Still to pay" when open. UTF-8 BOM, CRLF, RFC 4180 quoting, and text cells starting with = + - @ prefixed with ' so Excel never runs them as formulas. | `splitCsv` in `lib/closeTrip.ts`, `components/Expenses.tsx` |
| Dev | `/dev` "See a condition: dates and budget": **A settled trip** adds Sam and a shared expense if needed, records and confirms every payment the settle-up asks for, pretends a day after the trip and opens Money at the settle-up. | `components/DevTools.tsx` |

**Checked in the browser** (dev server on 3007, guest, Tokyo sample): "A settled trip" then Money (Settled, the
confirmed payment, the download: the file named `tokyo-split.csv`, starting with the bytes EF BB BF, with every
section); Wrap up (done "The trip is settled") and the head ("Settled: download the final split"); My trips
("Over · settled"); a 10 USD taxi paid by Sam added afterwards turned it back to "Settle up: Trip owner pays Sam 5.00".
`npm test` (277), `tsc`, `eslint`, `next build`.

**Open:** a payee with no account (e.g. "Sam") can never confirm, so a payment to them keeps the trip "waiting";
the owner might confirm for people with no account. The CSV is not offered over MCP.

# Live trip: Today as a live timeline, running late, and "Play the trip" (branch `claude/live-trip`)

Cut from `main` at a5f2864. No database change. Nothing here calls Claude.

| Area | Change | Where |
|---|---|---|
| Today, live | During the trip the Today tab opens with today's day as a timeline: **Now** (at a stop until when, or on a ride with the line and arrival, with a progress bar), **Next** (the stop and its time, "Leave by 12:23 (53 min)", the ride: line and direction, or the walk), and the whole day below with done stops ticked, the current row marked, and you on the map as a red dot. Driven by the trip's local time; it moves on by itself. | `components/TodayLive.tsx`, `components/Prepare.tsx`, `components/TripMap.tsx` (`traveler`) |
| Pure logic | `liveView` (status at a minute: before, leaving, riding, visiting, over; next leg; stops done), `legPosition` (along each ride by its own times, waiting at transfers; evenly along walks), `travelerPosition`, `rideText`, `fromNow`, `replanState`, `keepDays`, `timeChanges`, `changeText`, and the simulation's `simMinute`, `dayWindow`, `lateTrainLeg`. | `lib/live.ts`, `tests/live.test.ts` (20 tests, two through the real scheduler and checker) |
| Running late | "Running late by 15/30/45/60 min · Re-plan from now". On a ride it starts from where the ride arrives (late); at a stop it leaves it late; otherwise it leaves from where you are. The stops already made stay exactly as they happened, sights already visited never come back, earlier days are frozen, and later days' sights are held to their days for the rebuild (then released), so only what no longer fits today moves. It goes through `/api/revise` (`buildTrip`: real transit, nearby restaurants for open meals, no Claude). The result is a preview: what moved, in plain lines ("Pier 6 Restaurant 13:06 (was 12:34)", "moved Old North Church from day 2 to day 4"), the timeline and map showing it, **Keep this plan** (saves with the version check) or **Discard**. | `lib/live.ts`, `components/TodayLive.tsx` |
| Scheduler and checker | `DaySetting.done` (the stops already made: kept in front of the day, as they were) and `DaySetting.from` (the place the rest of the day starts from, at `start`). A day with `done` and no `from` is over and takes nothing new. The checker replays the done stops from the day's usual start, then jumps to `from` at `start`. A resumed day can still have lunch if it resumes by 13:30. Old plans have neither field and are unchanged. | `lib/types.ts`, `lib/scheduler.ts` (`frames`, the days' stops), `lib/checker.ts` |
| Play the trip | Development only (`#play` on the Today tab). Play/Pause, speed (5 to 40 trip minutes per second), a scrubber, the day, and a late train: the first transit ride from about 2.5 hours into the day runs 15 to 60 minutes late. When Play is pressed the re-plan for that late train is asked for in the background, so when the clock reaches it the new plan shows at once ("the bus 92 ran 30 minutes late" and what moved), the clock pauses, and Play carries on with the new afternoon. Nothing is saved unless Keep is pressed. | `components/TodayLive.tsx` |
| Dev | `/dev` "See a condition: dates and budget" (pick the trip): **Today, live: day 2 at 11:30** and **Play the trip**. A pretend time of day ("at HH:MM", trip time) beside the pretend date; the strip at the top says it and "use the real date and time" clears both. | `components/DevTools.tsx`, `components/DevClockBanner.tsx`, `lib/devClock.ts` (`pretendTime`, `setPretendTime`, `tripNow`) |

**How to demo:** `/dev`, Load Boston, pick it under Trip tools, then "Play the trip". Press "Play the day", set the
speed to 40 to skip the morning, then 10 around 14:00: at 14:31 the 92 bus is 30 minutes late, the new plan appears
(Cassin Young until 15:05, Old North Church and Skinny House to day 4, Fogg Museum 16:10). Play on, then Discard (or
Keep). For the real view: "Today, live: day 2 at 11:30", then "Re-plan from now" (about a minute: real transit).

**Checked in the browser** (dev server, guest, Boston sample): the live view at 11:30 (three stops ticked, at USS
Constitution, next Pier 6 at 12:34, leave by 12:23); Re-plan from now 30 min late (lunch kept at 13:06, the afternoon
later, two sights to day 4, Discard); Play the trip with the late 92 bus (the pre-asked re-plan shown at once, the dot
on the 93/109 buses afterwards); Keep (saved, the Plan tab's day 2 shows the morning as it happened and the new
afternoon). `npm test` (216), `tsc`, `eslint`, `next build`.

**Open:**
- **Production:** "Play the trip" is development only (`devClockAvailable`). For the live presentation it needs to be
  turned on in production (e.g. an env flag): the owner's decision, not done.
- A rebuild re-checks every leg of every day with real transit (about a minute on a 6-day trip). Play hides it by
  asking early; "Re-plan from now" shows a wait.
- The re-plan can still change later days a little: a sight moved off today takes a later day's room, which can push
  out one of that day's nice-to-haves ("dropped Massachusetts State House"), and spare sights may be added.
- Removing a stop already made (Plan tab, "remove") does nothing: it lives in the day's `done`, not the shortlist.
- The day's area line on the Plan tab names only the rebuilt part ("Mid-Cambridge").
- Not tested: a car trip, the arrival or departure day with flights, a trip whose plan has no state (it says to use Change plan).

---

# Before-trip help on Prepare (branch `claude/before-trip`, 2026-12-01)

Cut from `main` (bc7d7c7). No database change, nothing calls Claude, no new network calls: all of it comes from tables
kept by hand in `lib/beforeTrip.ts`.

| Item (before the trip only) | What it says | Where it comes from |
|---|---|---|
| Book tickets ahead | Each sight in the plan that usually sells out or needs a timed ticket, with "book by" counted back from the day it is on (e.g. Gardner Museum: 7 days), and "book now" once that date has passed. Links to the day. When none match: "Nothing in the plan needs booking ahead" (information only). | `BOOK_AHEAD`: about 50 well-known sights (name patterns, accents ignored) with lead days and why |
| Entry to <country> | What most visitors need (ESTA, UK ETA, Schengen and EES, TDAC, Visit Japan Web...), a reminder that it depends on the passport, and checkboxes: passport validity, the country's one task | `COUNTRIES` (about 45) |
| Good to know in <city> | Money and how people pay, plugs and voltage, tipping, emergency number, the transit card | `COUNTRIES`, `CITIES` (about 60, with their transit card) |
| Pack for <feel> weather | The month's usual highs and lows (°C and °F) and rain, from the city's averages, else roughly from the base's latitude and hemisphere; then a list shaped by the trip: days of clothes (laundry past a week), weather clothes, rain gear, temple or church cover-up (slip-on shoes where shoes come off), hiking, swimming, an evening outfit, room for shopping, kids, a driving license | `CITIES` (monthly averages), `packingList` |

- The country is found from a known city in the destination (the earliest named), else a country's name, else the
  plan's time zone. An unknown country gets no entry or good-to-know item, only the packing list.
- **Ticks** (bookings made, entry done, items packed) are kept in the viewer's browser (`localStorage`,
  `voyagent.ticks.<trip id>`): a packing list is per person. An item is done once every line is ticked (`withTicks`).
  The head's Next step skips these items, since the server cannot see the ticks; good-to-know items are never counted.
- Shown to members too (everyone travels). The Today and Wrap up views are unchanged.
- `store.facts` now also reads `draft->days`, `draft->>hotel_place_id` and `registry` (never the whole draft or the
  evaluation, whose legs carry route geometry) and sends only a short sight list to the browser: 1.8 KB for Boston.
- `/dev`: "See a condition: before-trip help" loads each sample 26 weeks later ("Boston in summer": warm-weather
  packing; Bangkok: the wet season). Under "dates and budget", "Booking deadlines ahead" (a month before) and
  "Booking deadlines passed" (two days before, "book now"). `shiftWeeks` in `lib/sampleDates.ts`.

**Checked:** `npm test` (211; `tests/prepare.test.ts` covers bookings, entry, good-to-know, packing by season and
activity, latitude fallback, ticks, members, phases; `tests/store.test.ts` the facts query), `tsc`, `eslint`,
`next build`. In the browser (dev server, guest): Boston showed the Gardner Museum "book by Sun, Jan 10", US entry with
ESTA, Boston's facts and the CharlieCard, "Pack for freezing weather" (2°C highs); ticks survived a reload and turned
items done ("2 of 8 still to do"); "Booking deadlines passed" showed "book now"; "Boston in summer" packed for 28°C.

**Not checked / open:** the tables are general guidance written from knowledge in December 2026, not live data (entry
rules change: ETIAS and K-ETA dates especially); a review by the owner before the presentation is worth it. Tokyo and
Bangkok not looked at in the browser (covered by tests). Ticks do not follow the traveler to another device; syncing
them would need a table.

---

# claude/integration: trip phases, dev conditions, hotel help and MCP together, plus clearer Prepare and Mark as paid (2026-12-01)

Merges `claude/trip-phases`, `claude/dev-conditions` and `claude/hotel-and-mcp-23a563`, then:

- **Plan problems named.** The checklist said "Fix 1 problem in the plan". It now says "Fix a problem on day 2:
  Isabella Stewart Gardner Museum is closed when you would be there (10:00–11:30); its hours are ...", lists every
  problem with its day when there are several, and links to that day (`#day-N` opens it on the Plan tab). The
  checker's messages were written for the planning agent; `problemText` rewords them for the traveler.
- **Flights.** "Add your flights" opens a card on the Plan tab (`#flights`): airports and times. The airports are
  found again near the trip's base and the days rebuilt with real transit, no Claude. A done "Flights" item has a
  Change link.
- **One tab that follows the trip.** `/prepare` is named Prepare before the trip, Today during it (the day, today's
  spending, problems on days still ahead) and Wrap up after it (expenses, each settle-up payment, the recap).
- **Mark as paid.** Each settle-up line has "Mark as paid"; payments made are listed with "waiting for Alex to
  confirm" or "confirmed by Alex", an "I received it" button for the person who got the money, and undo. Balances
  and the payments still to make count them. History logs each. **Needs migration 0006** in the Supabase SQL editor;
  before that the settle-up works as before and says the update is needed.

How to test: `/dev`, pick a saved trip, "A shared expense" (adds Sam and an 80 expense), then "After the trip".
Money shows "Sam → you 40" with Mark as paid; Wrap up lists the payment. Confirming needs Sam to be an account on
the trip (invite link, second browser).

Not tested: recording a payment against a real database (migration 0006 not run yet), confirming from a second
account, changing flights to an airport the map search cannot find.

# Hotel help and structured MCP (branch `claude/hotel-and-mcp-23a563`)

Cut from `claude/trip-phases`. No database change (the new `hotelHelp` answer lives in the trip's `intake` JSON). Nothing here calls Claude.


## 1. Hotel help

| Area | Change | Where |
|---|---|---|
| Form | With the hotel left empty, the form asks "Want help choosing where to stay?" (yes by default). Stored as `intake.hotelHelp`. | `components/TripForm.tsx`, `lib/types.ts`, `lib/store.ts` |
| Candidates | Hotels (and hostels, guest houses...) around the middle of the plan's sights from the free Nominatim search, a wider box if few; the 6 nearest are each timed to every sight with one batched Transitous one-to-many request (weekday 10:00, as the scheduler measures). Walkable sights use the walk time; sights transit cannot reach use the rough estimate and the average gets a `~`. Car trips use driving estimates. The best 3 are offered, and the planner's current base is scored too for comparison. | `lib/hotelSearch.ts`, `app/api/hotels` |
| Card | "Choose your base" at the top of the Plan tab's days while no hotel is named (owner only). Loads by itself when the traveler said yes, or when opened from the checklist link; otherwise one button. Each option: name, area, average minutes, "Price not checked" and a Booking.com search link for the trip's dates and travelers. The three show on the map as dashed numbered rings. | `components/ChooseBase.tsx`, `components/TripMap.tsx`, `app/globals.css` |
| Picking | "Stay here" names the hotel in the request, makes it every day's base and rebuilds with `buildTrip` through `/api/revise` (real transit, no Claude), then saves with the usual version check. A plan with no state just swaps its base and is checked again. | `lib/hotels.ts` (`withHotel`), `components/TripView.tsx` |
| Checklist | "Choose where to stay" links to the card (`#choose-base`) from Prepare and the head's Next step, and is done once a hotel is named. The head re-reads its next step after a save on the Plan tab. | `lib/prepare.ts`, `components/Prepare.tsx`, `components/TripPageHead.tsx` |
| MCP | `hotel_options` (three hotels with averages and booking links) and `choose_hotel` (rebuild and save, reports what moved). `create_trip` takes `hotel_help`; `finalize_trip` reminds the agent to offer hotels. | `lib/mcp/server.ts`, `lib/changes.ts` |
| Dev | `/dev`, "See a condition: hotel help and agents": "<city> without a hotel" per sample (its hotel cleared, help asked for, its hotel kept as the planner's base) shows the card; "Trip an agent just started" saves a trip with no plan, as `start_trip` leaves it (the Plan tab's "No plan yet"); the questions `start_trip` asks are listed. A separate section from `claude/dev-conditions`' "See a condition", so both merge. | `components/DevTools.tsx`, `app/globals.css` |

**Checked:** tests (`tests/hotels.test.ts`, `tests/prepare.test.ts`, `tests/mcp.test.ts`), `tsc`, `eslint`. In the browser (dev server, guest): Boston "without a hotel": the card loaded by itself with The Whitney Hotel, Wyndham Boston Beacon Hill and J. Miller Flats (26-27 min average to 50 sights, against 31 min from the planner's Back Bay base) and their rings on the map; "Stay here" rebuilt the days around The Whitney Hotel, saved, and Prepare showed "Where you stay ✓". Tokyo "without a hotel": the Prepare link opened the Plan tab at the card (`#choose-base`) with APA Hotel, Shoryukan and a third at 28-29 min, against 27 min from the planner's Shinjuku base; the card now says when the planner's spot is already as quick (picking a hotel then gives a real place to sleep, not shorter rides).

**Not checked:** the booking link's results on Booking.com itself; a car trip in the browser; `hotel_options` / `choose_hotel` from a real MCP client.

## 2. Structured MCP: the main way to start and edit a trip

| Area | Change | Where |
|---|---|---|
| One set of questions | Every question a trip starts from (destination, dates, flights, hotel or help choosing, travelers, budget and currency, getting around, longest walk, car rate, pace, interests) is in one table keyed by every `Intake` field, so a new field without a question does not compile. The form takes its labels, hints and choices from it; MCP takes its schema, its question list and its elicitation form from it. A test holds the form to it. | `lib/intakeQuestions.ts`, `components/TripForm.tsx`, `tests/intakeQuestions.test.ts` |
| `start_trip` | Replaces `create_trip`. Takes every answer by field, all optional. With a client that declared the elicitation capability, the missing ones are asked in a form (`elicitation/create`, up to three rounds, since an answer can open a question: a flight's time, a car's rate, help with the hotel). Otherwise nothing is created and it returns the open questions with their choices and suggestions for the agent to ask. A blank is a real answer where the question allows it (no flight, no hotel yet). | `lib/mcp/server.ts` |
| Prompt and instructions | `plan_trip` now starts with the questions (its `request` is optional) and says never to answer for the traveler; the server instructions list the edit tools. | `lib/mcp/server.ts` |
| Edits rebuild | `remove_stop`, `move_to_day`, `add_stop` now change the plan's state and rebuild with `buildTrip` (the website's `/api/revise` path: real transit, open meals filled nearby, no Claude), instead of patching the days and dropping the state. Moving pins the sight to the day; restaurants follow their sights. Plans without a state (edited stop by stop before) keep the old patch-and-check. | `lib/mcp/server.ts` |
| New edit tools | `set_day` (late start, early end, pace of one day, or clear), `budget_options` (read-only: projected spend from real expenses plus the plan, paid sights to leave out, suggested ones), `fit_budget` (`leaveOut` then rebuild), plus the hotel tools from part 1. | `lib/mcp/server.ts`, `lib/money.ts` |
| Replies | After each change: what moved (`lib/changes.ts`: sights added, dropped, moved between days, restaurants swapped, the base), what the app fixed by itself, the plan with stop indexes, and the check's errors and warnings. | `lib/changes.ts` |
| Saving | Every edit saves over the version it loaded, so a change made on the website in the meantime gets a 409 ("changed elsewhere") instead of being overwritten; an open trip page updates live as before. | `lib/store.ts` (unchanged) |

**Elicitation over HTTP:** the `/api/mcp` endpoint is stateless (each request gets a fresh server, so any server instance can answer). A stateless server never sees the client's `initialize`, so it does not know the client can elicit, and it could not receive the answer anyway (it arrives as a new request). Over the deployed endpoint, clients therefore get the `start_trip` question list, which works everywhere. The elicitation path is used on any connection that keeps a session (tested with the SDK's in-memory transport). Making it work over HTTP needs stateful MCP sessions (session ids kept in memory or a shared store), which on Vercel means sticky sessions or a store: a decision for later.

**Checked:** 183 tests (`tests/mcp.test.ts` drives the real server with an MCP client: questions refused and listed, dependent questions, elicitation with two rounds, a declined form, move/remove/add/set_day rebuilding and saving, a 409 on a stale version, budget options and fit; `tests/intakeQuestions.test.ts`), `tsc`, `eslint`, `next build`. In the browser: the form's labels from the shared questions and the hotel question appearing when the hotel is cleared.

**Not checked:** any of it from a real MCP client (Claude Desktop, Claude Code, MCP Inspector: the Inspector is an npm download, not run without the owner's OK); a real elicitation form in a client; the rebuild tools' timing on a real multi-day trip over MCP (each rebuild runs real transit for every leg, a minute or two, within the 300 s limit).

---

# Invite sign-in flow (branch `claude/join-flow`)

Cut from `claude/profile`. No database change. **Supabase dashboard:** add `http://localhost:3000/join` to Authentication, URL Configuration, Redirect URLs (and `SITE/join` when deployed).

- A guest opening an invite link sees only the trip's name and the sign-in / create-account form. The site's menu shows just the logo on `/join`, and the guest-trips and invite banners stay off it.
- After signing in, creating an account, coming back from Google or opening the confirmation email, `/join` picks the remembered invite up and joins the trip without another click, then opens it.
- Creating an account that needs email confirmation now replaces the form with a "Check your email" panel: confirm before signing in, it may land in spam, and a "I have confirmed it: sign in" link. Same on the Profile page.
- The two banners (guest trips to bring along, a pending invite) share one `.notice` style: text left, actions right, even padding, wraps on phones.

**Second pass:** **run `supabase/migrations/0005_history.sql`** (after 0004).
- Members can add, change and delete expenses and receipt photos, not just view. Rows stay owned by the trip's owner (they move with the trip) and receipts go in the owner's folder; the plan, budget, re-plan and sharing stay the owner's.
- A **History** tab: every expense added, changed or deleted, receipt photos, people added, renamed or removed, members joining, leaving or removed, with who did it (their name at the time) and when, grouped by day. Each entry keeps the expense before and after (`details`) for a later undo. Writing the history never blocks a change: before 0005 it is only logged on the server. `trip_activity`, `listActivity`, `components/History.tsx`.
- An edit in the history names only what changed ("amount 4.00 USD → 5.00 USD, note \"bus\" added"). Checked in the browser after 0005: add, change and delete each show with who and when.
- The invite page matches the rest of the app: the profile's ruled head, the trip as a postcard with its city photo (as on My trips), and beside it "Sign in to open it" with the profile's form styling (the form rules now apply to `.profile` and `.join`); stacked on phones.
- Fix for "stuck at Joining...": joining now opens the trip as a fresh page instead of an in-app navigation, gives up after 20 s with "reload this page to try again", and a sign-in link that cannot be used no longer leaves every request on the page waiting (it says so at the top and carries on). The "someone shared a trip" banner now joins in one click ("Open the trip" goes to `/join`, which joins a signed-in account at once). An owner opening their own link no longer leaves the invite remembered.
- "Sights and tickets" is now "Sights", and long category names wrap in the pie's legend and are shortened in its middle. A new expense is paid by whoever adds it (the owner when the adder is not on the list yet).
- **No silent account switches.** The Supabase client no longer adopts a sign-in from the address by itself. `components/SessionSwitch.tsx` reads it first: for a guest, nobody or the same person it signs in as before; for a different signed-in account it asks "Switch accounts?" (stay is the default). Pages wait for the answer before loading anything, so nothing loads as the wrong account. Covers Google, confirmation, reset and email-change links. Opening the confirmation link in the main browser now leaves the main account signed in unless you choose to switch; the email is confirmed either way.

**Checked:** in the browser, a second guest opening a real invite link (only the logo and the form); with migration 0004 run, the People tab, adding Sam, an expense Sam paid shared by everyone, and the settle-up ("Trip owner pays Sam 40.00 USD"). `tsc`, `eslint`, tests. **Not checked:** a real sign-up and the confirmation email, Google from `/join`.

---

# Profile: name, email, password (branch `claude/profile`)

Cut from `claude/sharing`. No database change (the name lives in the Supabase user's metadata).

- Creating an account asks for a name. Google sign-ins bring theirs (`full_name`).
- The Account section shows name, email and password, each with "change", which unfolds its own form. A new email takes effect once the confirmation link Supabase sends is opened (it counts against the project's email limit until custom SMTP is set up).
- The sign-out button is gone from the Account section; signing out stays in the site's account menu (`components/AccountNav.tsx`).
- The name is what a trip's list of people and the members list show for that account (`lib/store.ts`); a name changed later does not rename someone already on a trip.

Files: `components/AccountPanel.tsx`, `lib/account.ts`, `lib/supabase/browser.ts` (`setName`, `changeEmail`), `lib/auth.ts`.

**Checked:** 142 tests, `tsc`, `eslint`, `next build`; the sign-up form with its name field in the browser. **Not checked:** the signed-in view, a name or email change (needs a real account).

---

# Shared trips and per-person splits (branch `claude/sharing`)

Cut from `claude/money` at `af6f6d0`. **Run `supabase/migrations/0004_sharing.sql` in the Supabase SQL Editor first** (after 0003). Until then the Expenses and People pages say the database is out of date; My trips and the plan still work.

| Area | Change | Where |
|---|---|---|
| Invite links | The owner makes a link on the new People tab (`/join#inv_...`, 24 random bytes, only its sha-256 stored, 14 days, revocable, at most 10 open). The token is in the fragment, so it never reaches a server log. | `lib/invites.ts`, `app/api/trips/[id]/invites`, `components/People.tsx` |
| Joining | `/join` shows the trip and a "View this trip" button. Accounts join as viewers; a guest is asked to create an account first, and the link is remembered in that browser and offered again after sign-in. | `app/join`, `components/JoinTrip.tsx`, `components/PendingInvite.tsx`, `app/api/join` |
| Access | `access()` in the store: owner or member, else 404. Reads (trip, version, expenses, people, members) allow members; every change stays owner-only. Row level security mirrors it (`is_trip_member`), so a member's live updates work. | `lib/store.ts`, migration 0004 |
| Viewer mode | Plan: no remove, no Change plan, budget shown not editable, a "shared with you to view" tag. Expenses: no add, edit, delete, photo or re-plan. My trips: a "Shared with you" group. | `components/TripView.tsx`, `components/Expenses.tsx`, `app/trips/page.tsx` |
| People | Each trip has a list of people, with or without an account; the owner is added automatically, members join it on accepting. Rename, add, remove (not while an expense names them). Leaving or being removed keeps the person for past expenses but unlinks the account. | `trip_people`, `app/api/trips/[id]/people` |
| Splits | An expense has "Paid by" and "Shared by" (chips, default everyone; "everyone" is stored as null so people added later share too). The old split count stays only for trips without the people list. | `components/Expenses.tsx`, `lib/store.ts` |
| Settle up | Each person's paid, share and balance, and the fewest payments that even it out: exact for up to 15 people with a balance (largest number of zero-sum groups, by dynamic programming over subsets, then one payment fewer than each group's size), greedy beyond. Whole cents, odd cents to the first people. "Who owes whom so far" during the trip, "Settle up" after it. | `lib/settle.ts`, `tests/settle.test.ts` |

**Checked:** 142 tests (`tests/settle.test.ts`, `tests/sharing.test.ts`), `tsc`, `eslint`, `next build`. In the browser: only the page before migration 0004 (clear error).

**Not checked:** anything after 0004 in the browser, including a second account joining through a link.

---

# Wave 3: money (branch `claude/money`)

Cut from `claude/deploy`. **Before receipts work, run `supabase/migrations/0003_receipts.sql` in the Supabase SQL Editor** (it creates the private `receipts` bucket and its per-user policies; the `expenses` table already exists from 0001). Nothing here calls Claude.

| Area | Change | Where |
|---|---|---|
| Expenses | The Expenses tab is real: add, edit and delete what was spent (amount, currency, category, day, the stop, a note). | `components/Expenses.tsx`, `components/moneyClient.ts` |
| Receipts | A photo per expense. The browser shrinks it to 1600 px JPEG, the server checks the type and the first bytes, and stores it at `<user>/<trip>/<expense>-<random>.jpg` in a private bucket. The page gets 1-hour signed links. Replacing or deleting an expense, or deleting the trip, removes the photo. Only stored: no parsing. | `app/api/trips/[id]/expenses/**`, `lib/store.ts`, migration 0003 |
| Spending vs. plan | Planned and spent per category and per day; a projection (spent so far + the plan for the days ahead; today counts at whichever is more). Lodging and other currencies are shown but not counted, since the budget covers sights, meals and transport only. "Today" is in the trip's time zone. | `lib/money.ts` (`spending`) |
| Budget re-plan | When the projection is over, the page lists every paid sight still ahead: optional ones costliest first, ticked until the gap is covered; must-sees unticked for the traveler to decide. Meals and past days are never touched; the meals' planned cost is shown with how much less per meal would close the gap. "Re-plan the rest of the trip" rebuilds through `/api/revise` (real transit, no model), pinning places on past days to their dates and dropping paid spare sights so they are not put back, then saves. | `lib/money.ts` (`fitBudget`, `leaveOut`) |
| Recap | After the last day: spent against the budget and the plan, per day, the costliest day, the biggest expenses, categories over plan, lodging, receipt count. | `lib/money.ts` (`recap`), `components/Expenses.tsx` |
| Store | `listExpenses`, `createExpense` (checks the trip is the user's, since the secret key skips that policy; 1000 per trip), `updateExpense`, `removeExpense`, `setReceipt`, `removeReceipt`; every query filters by user. | `lib/store.ts` |

**Second pass (same branch), after review:**
- Trip tabs sit in their own row above each page's head (`app/trips/[id]/layout.tsx`), so Plan and Expenses never move.
- The plan page fills the screen: the days scroll in their column, the map stays put and takes 42% of the space on every device (right side when wide, top when narrow; the legend is hidden on phones). The map re-frames the trip when its box changes size. `useFitToScreen` in `components/TripView.tsx`, CSS under `.trip--plan`.
- Food is gone from expenses: no food category, meals count neither as planned nor as spent, no meal advice in the re-plan. Migration 0003 turns earlier food expenses into "other".
- Expenses can be split: "split between N people" (default: everyone on the trip), shown per person, and "one person's share" at the top. Column `split_count` in 0003.
- The budget can be changed in place, on the Expenses page and in the Plan header, with no re-plan (`withBudget` in `lib/money.ts`, `components/BudgetEditor.tsx`).
- The per-day Spent column always shows (it was blank for days still ahead, which before the trip is all of them) and includes lodging.
- "Stay within the budget" is one line until opened.
- Expenses page restructured: figures and a "+ Add expense" button at the top (opens the form there); each day opens to its expenses, which can be edited, removed or added to on that day; a "No day" row; spending by category last. The list at the bottom is gone.
**Third pass:**
- Meals are out of every budget calculation: the checker's total (`lib/checker.ts`), the scheduler's budget trimming (`lib/scheduler.ts`), the planner's restaurant instruction, the MCP `create_trip` budget description, and the Plan header (worked out from the days by `plannedTotal`, so trips checked earlier add up the same way). The new-trip form says the budget covers sights, tickets and local transport, not meals, the hotel or flights. Bench numbers will drop by the meal costs.
- A donut of spending by category (planned when nothing is spent yet) beside the table, with a legend carrying every value and a hover readout (`components/CategoryPie.tsx`). Colors are the day colors in a fixed order, checked with the dataviz palette validator (passes with labels).
- Motion: buttons ease between states and give slightly on press; the add form, an opened day and the budget panel unfold; pages fade in. All of it is off with reduced motion.
- Closing motion too: panels fold away instead of vanishing (`components/Unfold.tsx`: `Unfold` and `useLeaving`), used for the add form, each day, the budget panel and the Change plan popover. The landing's pitch rises in on arrival and its steps and links rise in as they scroll into view (`components/Reveal.tsx`).
- Later, not in this pass: adding expenses in bulk through a chat box, and a collaborator who can view the trip.

**Checked:** 119 tests (`tests/money.test.ts`, `tests/expenses.test.ts`), `tsc`, `eslint`, `next build`. In the browser (dev server, guest, Boston sample with a 600 USD budget): the page, adding a 42.50 USD expense (projection 905 → 947), ticking Old State House and re-planning (took about two minutes of real transit lookups; saved as a new version, projection 919), a receipt upload refused with the "run 0003" message (the bucket does not exist yet) and a PNG-labelled JPEG refused.

**Not checked:** a stored receipt and its signed link (needs migration 0003), the recap screen with a real past trip (unit tests only), a phone camera photo (HEIC on Safari is drawn by the browser; other browsers may refuse it with a message).

**Limits:** receipt photos of a guest who brings trips into an account stay in the guest's folder (the server reads them by path, so they still show). Meal prices are the planner's estimates, so the re-plan does not swap restaurants.

---

# Deployment prep (branch `claude/deploy`)

Cut from `claude/live-updates`. No database change. Nothing was created, linked or deployed.

| Change | Where |
|---|---|
| Step-by-step guide for Vercel plus the existing Supabase project: costs, env vars, region, Supabase redirect URLs, Google, Claude Desktop, checks. | `DEPLOY.md` |
| `maxDuration = 300` (the Vercel Hobby maximum) on `/api/plan`, `/api/check`, `/api/revise`, as `/api/mcp` already had. | `app/api/*/route.ts` |
| Every setting listed, with `CACHE_DIR=/tmp/voyagent-cache` for Vercel and `ANTHROPIC_AUTH_TOKEN`. | `.env.local.example` |

No code depends on the site's address: the MCP URL on the Account page and the sign-in redirects use the page's own origin.

**Checked:** 99 tests, `tsc`, `eslint`, `next build`. **Not checked:** a real Vercel deployment.

---

# Live trip updates (branch `claude/live-updates`)

Cut from `claude/landing-redesign` at `e984c0a`. No database change.

**What was wrong.** Nothing on the server, as of today: a script signed in as a guest with the public key got every update event, with and without the `id=eq.` filter, for small rows and for 700 KB rows (the big columns are dropped when unchanged, `id` and `version` always arrive). The open trip page also got them. The earlier failure could not be reproduced; the likely causes were Realtime picking up the `0002` publication change late, and the browser joining before its token was set (`setAuth` was not awaited, so the channel could join with the public key, which row level security treats as nobody). An update sent in the first second after joining, before Realtime reports "Subscribed to PostgreSQL", is also missed.

| Change | Where |
|---|---|
| The channel joins only after the user's token is set, and uses the server-side `id=eq.` filter again. | `lib/supabase/browser.ts` (`watchTrip`) |
| A backup version check: once when the push connects, when the tab comes back into view or online, every 15 s while the push is down and every 2 min while it is up; skipped while the tab is hidden. Each version is reported once. | `lib/liveTrip.ts` (`followVersion`), `tests/liveTrip.test.ts` |
| `GET /api/trips/[id]?only=version` returns just the version. | `app/api/trips/[id]/route.ts`, `lib/store.ts` (`version`) |

**Checked:** 99 tests, `tsc`, `eslint`, `next build`. In the browser (dev server, guest): a Boston sample trip open on `/trips/[id]`, its version bumped with the server key, the page showed "updated from elsewhere" within about a second, with one version check at connect.

**Not checked:** an edit from Claude Desktop over MCP (same database update, so it should behave the same); the fallback check with Realtime actually down (covered by the unit tests only).

---

# Password and Google sign-in (branch `claude/password-login`)

Cut from local `main` at `5c5d479`. No database change.

| Area | Change | Where |
|---|---|---|
| Sign in | Email and password, or "continue with Google". The emailed sign-in link and code are gone. | `components/AccountPanel.tsx`, `lib/supabase/browser.ts` |
| Create account | Email and a password typed twice (8 characters or more). A guest who creates an account brings their trips along without being asked; a guest who signs in to an existing account (password or Google) gets the "bring them?" offer. | same, `lib/guestCarry.ts` |
| Forgot password | The one email left: a link that signs the user in and asks for a new password. Works for old accounts made with an emailed code. Signed-in users can change their password. | same |
| Google check | Before leaving for Google, the page asks Supabase whether Google is turned on, and says so in plain words if not. | `lib/supabase/browser.ts` |
| Messages | Wrong password, weak password, unconfirmed email, Google not turned on. | `lib/account.ts` |

**Supabase dashboard (your part):**
1. Authentication, Sign In / Providers, Email: keep it on; turn **Confirm email** off so creating an account sends no email. (With it on, the app still works: it asks the user to open the confirmation first.)
2. Google: in Google Cloud Console, APIs & Services, Credentials, create an OAuth client ID (Web application). Authorized redirect URI: `https://<your-project>.supabase.co/auth/v1/callback` (shown on Supabase's Google provider page). Paste the client ID and secret into Supabase, Sign In / Providers, Google, and turn it on.
3. Authentication, URL Configuration: the redirect URLs must include `http://localhost:3000/account` (and the deployed site's `/account` later).

**Checked:** `tsc`, `eslint`, `next build`, 92 tests. In the browser: the page, the mismatched-password check, the "Google is not turned on" message.

**Not checked:** a real sign-up, sign-in, Google round trip and reset link (they need the dashboard settings above).

---

# Scheduler v2 (branch `scheduler-v2`)

Cut from `improvements` at `01dc62e`, then `main` merged in at `4b8b9a1`. No database change.

| Area | Change | Where |
|---|---|---|
| Scheduler | Measures real transit between areas before arranging days; keeps 15 min before closing for sights and meals; a repair pass moves, shortens or drops stops that do not fit; idle time of an hour or more is filled from spare sights; a hard minimum checks the shortlist covers the trip; revisions keep other places on their days. | `lib/scheduler.ts`, `lib/rules.ts` |
| Trip state | `TripState` (shortlist, restaurant picks tied to the sights around them, per-day start, end and pace, rejected restaurants) is what a plan is built from. `buildTrip` is the one build path. The state is saved in `draft.state`, so saved trips, samples and MCP carry it with no migration. | `lib/trip.ts`, `lib/meals.ts`, `lib/types.ts` |
| Planning tools | `PlanSession` now works on the state: `edit_trip` for revisions, picks follow their sights, gap suggestions in the report, open meals filled before the check. The built-in planner refuses meals and finalize while a thin shortlist leaves free time (`requireFull`); MCP agents only see the free time in the report. | `lib/planSession.ts`, `lib/planner.ts` |
| Old planner | The "agent writes every day" planner and the dev toggle are gone. | `lib/agent.ts`, `components/DevTools.tsx`, `components/planClient.ts` |
| Edits | Removing a stop rebuilds the days from the state (`/api/revise`, signed in); a removed restaurant is swapped for another nearby. A draft an MCP agent edited stop by stop drops its state and falls back to the old patch-and-check. | `components/TripView.tsx`, `app/api/revise`, `lib/mcp/server.ts` |
| UI | Card itinerary, redesigned trip form, centered map arrows, no 3D buildings, the leg's origin stop highlighted. Bangkok sample replaces Paris; samples rebuilt; `/try` moves the state's dates with the trip. | `components/`, `lib/samples/`, `lib/sampleDates.ts` |
| Bench | `npm run bench`, `bench:revisions`, `samples`: free measurements with no Claude calls. | `bench/` |

**Checked:** `tsc`, `eslint`, `next build`, 86 tests. Bench: 0 errors, 0 lost meals, 0 dropped must-sees, 0 rearranged days; 15 of 15 revisions with 0 other sights moved. The bench gives the same numbers before and after merging `main`. Against the stored baseline, warnings went 23 to 29 and idle time 29.2 to 30.7 h because the transit timetables fetched today differ.

**Not checked:** anything behind sign-in in the browser (no Supabase in the local `.env.local`), so removing a stop on a saved trip and `/try` were not run end to end; a real Claude run (edit_trip, the thin-shortlist refusal, restaurant picks tied to sights); MCP schedule, edit and finalize against a real client.

---

# Guest trips carried into an account (branch `claude/guest-carry`)

Signing in to an existing account replaced the browser's guest session, and the guest's trips stayed behind. Now:

- Before a guest's sign-in email is sent, the browser gets a **pass** from `POST /api/account/carry`: the guest's id, signed by the server (HMAC keyed from the Supabase secret), valid for 7 days, kept in that browser's local storage. No pass when the guest has no trips.
- After signing in, every page shows "You had N trips as a guest in this browser. Bring them into this account?" **bring them** calls `POST /api/account/carry/claim`, which checks the pass, that the caller is a real account and that the guest is still a guest, then moves the trips (and their expenses) with `moveTrips` in `lib/store.ts`. **leave them** drops the offer.
- Files: `lib/carry.ts`, `lib/guestCarry.ts`, `app/api/account/carry`, `components/GuestTripsOffer.tsx`, `components/AccountPanel.tsx`.
- The "too many emails" message now says it is the site's limit (Supabase's built-in sender allows only a few emails an hour) and that a confirmed browser is already signed in. The real fix is custom SMTP in Supabase.

Tested: the pass (tests/carry.test.ts), typecheck, lint, build. **Not tested in the browser**: the full guest → sign in → bring them flow, since each try sends a real email and the project was at its email limit.

---

# Wave 2: MCP server (branch `claude/mcp-server`)

Cut from `main` at `0f3f2c1`. Not merged or pushed. **Before testing, run `supabase/migrations/0002_agent_tokens.sql` in the Supabase SQL Editor.**

| Area | Change | Where |
|---|---|---|
| Shared tools | The planner's schedule / choose meals / finalize tools moved into `PlanSession`, used by the built-in planner and MCP. No behavior change: the eval dry run gives identical plans. | `lib/planSession.ts`, `lib/planner.ts` |
| Agent tokens | Personal tokens (`voy_...`), created and revoked on `/connect`, stored as sha-256 hashes, at most 10 per user, last use recorded. | `lib/agentTokens.ts`, `lib/store.ts`, `app/api/agent-tokens`, `components/AgentTokens.tsx` |
| MCP endpoint | `/api/mcp`, stateless Streamable HTTP with JSON responses, bearer token auth, per-user limit (`agentLimiter`), slow tools also take a check slot. `maxDuration` 300 s. | `app/api/mcp/route.ts`, `lib/mcp/server.ts` |
| Tools | list_trips, get_trip, create_trip, find_place, search_places, schedule_trip, choose_meals, finalize_trip, remove_stop, move_to_day, add_stop, check_trip; prompt `plan_trip`. | `lib/mcp/server.ts` |
| Work in progress | Places found and the planning session are kept in `trips.work` between calls, without changing the plan's version. finalize_trip saves the plan and clears it. | migration 0002, `lib/store.ts` |
| Live updates | The trip page listens to Supabase Realtime and reloads when the trip's version goes up elsewhere. A trip with no plan yet says so. | `lib/supabase/browser.ts` (`watchTrip`), `components/TripView.tsx` |

Tests: `tests/mcp.test.ts` drives the server with a real MCP client over an in-memory transport (fake store, mocked map apis and checker).

**Checked** over real HTTP with a real token (local production build, real map and transit apis, no Claude calls): token created on `/connect`; create_trip, find_place, schedule_trip, get_trip, finalize_trip (5 s), remove_stop and add_stop, each saving a new version; 401 without a token. finalize_trip now refuses while meal slots are empty, after a test run saved placeholder meals that failed the check.

**Live updates do not work yet.** Supabase sends trip change events to a server-key subscriber without a row filter (the large columns are dropped, `id` and `version` arrive), but nothing with an `id=eq.` filter, and the browser page has not received any events, even after switching to filtering in the browser. Next suspects: Realtime authorization for the signed-in guest (row level security on `trips`) or the browser client's realtime token. Until then the page shows an agent's change on reload, and an autosave over it gets the usual 409 "reload latest".

**Claude Desktop works** (Windows, Microsoft Store install, through `mcp-remote`): it planned a trip that showed up on `/trips`. What it took:
- This install reads `%LOCALAPPDATA%\Claude-Data\claude_pzs8sxrjxfjjc\claude_desktop_config.json`, not `%APPDATA%\Claude\...`; Settings → Developer → Edit Config is the reliable way to find it.
- The token must be in the server entry's `env` block, as the Connect page shows: Desktop does not pass the user's own environment variables to `mcp-remote`. Without a token, `mcp-remote` falls back to OAuth and fails with a 404.
- Start the app before Desktop, or reconnect Voyagent from Settings → Developer; otherwise it fails with "fetch failed".
- Closing the Desktop window does not quit it; quit from the tray icon.

**Not checked yet:** MCP Inspector, Claude Code, Codex, a manual edit's opening-hours effect (removing a stop can move the next one before its opening time; the checker flags it, nothing re-arranges it).

---

# Wave 1: accounts and access (branch `claude/accounts-access-8c2512`)

Cut from `main` at `ee1b61e`. Not merged or pushed.

## What changed

| Area | Change | Where |
|---|---|---|
| Accounts | A guest can link an email: the same Supabase user becomes permanent, so trips carry over. Returning users sign in with an emailed link or code (no passwords) and can sign out. Account area in the nav. | `lib/account.ts`, `lib/supabase/browser.ts`, `app/account`, `components/Account*.tsx` |
| Sign-in required | `/api/plan` and `/api/check` answer 401 without a valid session (guests count). All limits are counted per user id, no longer per IP. | `lib/auth.ts` (`admit`, `withUser`), API routes |
| Own API key | Optional key on the Account page, kept in the browser's local storage, sent in the `x-anthropic-key` header, used for that run only. Redacted from anything sent back. Signing out removes it. | `lib/apiKey.ts`, `lib/browserKey.ts`, `lib/agent.ts` (`modelClient`) |
| `REQUIRE_USER_KEY` | When on, the owner's key is never used. Any value except `false`, `0`, `no`, `off` or empty turns it on. **Set it in production.** | `lib/apiKey.ts` |
| Free demo | `/try`: a sample trip is checked, saved as the visitor's trip and opened. No Claude call. Past sample dates move forward by whole weeks. | `app/try`, `components/SampleTrips.tsx`, `lib/sampleDates.ts` |
| For future sessions | `CLAUDE.md` | |

## Which key a run uses

`chooseKey()` in `lib/apiKey.ts`: the user's key if sent; otherwise 403 when `REQUIRE_USER_KEY` is on, 503 when the server has no key, else the server's key.

## Behavior changes

- Planning and checking now need Supabase. Without it they answer 503; before, the app planned without saving. This includes `/dev` samples.
- Internal: `withLimit` and `clientKey` are gone; `callModel` takes the client first; `runPlanner` and `runAgent` take an optional user key last.

## Supabase dashboard (your part)

1. **Authentication → Sign In / Providers**: turn on **Allow manual linking** (needed to link an email to a guest; not checked, the public settings do not show it). **Anonymous sign-ins**, **Email** and **Confirm email** were already on.
2. **Authentication → URL Configuration**: set **Site URL** to your app's address (`http://localhost:3000` in development) and add `http://localhost:3000/**` to **Redirect URLs**, plus the deployed address later.
3. **Authentication → Emails (templates)**: to let people type a code, add `{{ .Token }}` to the **Magic Link** and **Change Email Address** templates. Links work without this.
4. **Custom SMTP** (same Emails area), before anyone outside your team signs up: Supabase's built-in email service is meant for testing, with a very low hourly limit and, as far as we know, delivery only to project team addresses.

## How to test

```bash
npm test
npm run dev
```

- `/try`: load a sample, remove a stop, reload.
- `/account`: link your own email, open the link, check the nav shows it and the trips are still there. Then sign out and sign in again.
- `/account`: save a fake key, plan a trip: it should end with `Claude API 401 ... the API key was rejected`.
- `curl -X POST http://localhost:3000/api/plan` should answer 401.

## What was checked, and what wasn't

**Checked** in the browser against the real Supabase project: 401 for plan, check and trips without a session or with a forged token; the Boston sample from `/try` (0 errors), saved and edited; `/dev` loads; sign-in for an unknown email; a rejected test address; the "confirm your email" screen (the email request's response was faked) and "I opened the link" before confirming; own key: none (403), malformed (400), fake (clean 401 from Anthropic, not echoed, not in server logs).

**Not checked:** a real confirmation or sign-in email (link and code), so the guest → member step has not run end to end; sign out of a real member; the **save key** button (the fake key was put in local storage directly); a real Claude run with a real key.

## Limits to know

- Guest accounts are free to create, so per-user limits do not cap total spending on the owner's key. `REQUIRE_USER_KEY` does. Supabase's own limit on anonymous sign-ins and its CAPTCHA option are further guards.
- Signing in to an existing account leaves the guest's trips behind; the page says so. There is no merge.
- A user's key in local storage can be read by any script running on the site.

---

# `improvements` branch: what changed and why

Branched from `main` after `new-scheduler` was merged in (`24b0837`). This branch is **not merged into `main`**. Review it, then open a PR when you're ready.

## TL;DR

- **Bug fixes:** removing a stop, transit outages, lunch timing, the cache, timezones, budget math.
- **Fewer false errors:** the scheduler and checker now separate *fixed starts* from *"not before" holds*. On the Boston sample, the first real-transit check went from 3 false errors to 0.
- **Real-time rescheduling:** when the real transit check fails, the plan is rearranged once using the travel times actually measured. Dropping a stop is now the last resort.
- **Lower Claude cost:** effort now defaults to `low`, the model is configurable, the tool list stays stable so prompts cache, and every run logs its tokens and cost.
- **New map:** easier to read and interactive (click, hover, step through a day). The itinerary list is linked to it.
- **Tests:** there's now a vitest suite (38 tests). Run `npm test`.

## How to try it

```bash
npm install
npm test          # 38 unit tests, no network needed
npm run dev       # then open /dev, click "boston sample" (no Claude call); it saves and opens the trip
```

To run a real plan, copy `.env.local.example` to `.env.local` and set `ANTHROPIC_API_KEY`. Look at the end of the log for the line `run total (...)`: it shows tokens and an approximate $ cost.

## New settings (all optional, see `.env.local.example`)

| Variable | Default | What it does |
|---|---|---|
| `PLANNER_MODEL` | `claude-opus-5-5` | Model used by the planner (e.g. `claude-sonnet-5-5` to compare) |
| `PLANNER_EFFORT` | `low` | `low` / `medium` / `high` / `xhigh` / `max` |
| `PLAN_RUNS_PER_HOUR`, `PLAN_MAX_CONCURRENT` | 10, 3 | Per-visitor and at-once limits for `/api/plan` |
| `CHECK_RUNS_PER_HOUR`, `CHECK_MAX_CONCURRENT` | 120, 6 | Same, for `/api/check` |
| `CACHE_DIR` | `.cache` | Where API responses are cached |

## Site structure

The single page is now a barebones multi-page site. Styling is minimal on purpose: this is the structure to build UI on.

| Route | What it is |
|---|---|
| `/` | Landing: what Voyagent does, links to start a trip and see my trips |
| `/trips` | My saved trips: open, delete, new trip (`useSavedTrips`) |
| `/trips/new` | The trip form. Planning streams its log here, with "stop planning". The plan is saved as a new trip and the browser goes to `/trips/[id]` |
| `/trips/[id]` | The trip (`components/TripView.tsx`): summary, map and itinerary with focus sync, problems, budget, remove stop, "ask for a change" (replan), autosave and the 409 "reload latest". Loaded through `GET /api/trips/[id]`, so it survives a reload |
| `/trips/[id]/expenses` | Placeholder: "coming soon: track spending against the plan" |
| `/connect` | Placeholder: connect your own agent (Claude Desktop, Codex) over MCP |
| `/dev` | Development only (404 in production): sample plans (saved as new trips, then opened), the planner toggle (kept in `localStorage`, used by new trips and replans), reschedule and save-as-sample on a saved trip you pick |

The root layout has the top nav (Voyagent, My trips, New trip, Connect agent, and Dev in development). Trip pages have a sub-nav (Plan, Expenses). Both read the trip id inside `<Suspense>`, as `cacheComponents` requires for request-time params.

Shared browser code moved out of the old page into `components/planClient.ts`: plan types, `streamPlan`, `checkPlan`, `readJson`, and the save-status text. `useSavedTrips().save` now returns the saved version (or `null`), so a page can navigate to the new trip's id. A failed list refresh after a successful save no longer reports the save as failed.

When Supabase is not configured, `/trips` says saving is off, and `/trips/new` and `/dev` show the plan on the page, unsaved, instead of navigating.

Not exercised in the browser: a real Claude plan from `/trips/new` (it costs money), and the Supabase-off mode.

## Changes in detail

### 1. Bugs fixed

| Problem | Fix | Where |
|---|---|---|
| "Remove" deleted two stops when a meal was held at a sight (they share a `place_id`) | Stops are removed by their position in the day. `TimedStop` now has an `index` field. | `app/page.tsx`, `lib/types.ts`, `lib/checker.ts` |
| A Transitous outage looked like an impossible plan, and `verify` then dropped sights | A failed lookup is now a `lookup_failed` **warning** with an estimated leg. It never causes an error or a drop. | `lib/checker.ts` |
| `verify` found stops by parsing error text (`message.split(":")`) | Every `Issue` carries a `placeId`, and issue codes are a typed union `IssueCode` | `lib/types.ts`, `lib/verify.ts` |
| Scheduler allowed lunch until 15:00 but `LUNCH.to` was 14:00; the checker never checked lunch | One rule in `rules.ts` (`LUNCH_EARLIEST` / `LUNCH_LATEST`). The scheduler orders the day around lunch, and the checker adds a `lunch_time` warning. | `lib/rules.ts`, `lib/scheduler.ts`, `lib/checker.ts` |
| The cache never expired, and crashed on read-only disks (serverless) | Each entry has a time limit (transit: 1 week, others: 1 month). Files are written atomically, a corrupt file counts as a miss, and the cache falls back to memory if the disk can't be written. Identical requests in flight share one fetch, and an expired answer is used when the API is down. | `lib/http.ts` |
| No limits or cancellation on `/api/plan` | Per-visitor and at-once limits (in-memory, one server process). Closing the page or clicking **stop planning** cancels the Claude run. | `lib/limits.ts`, `app/api/*/route.ts`, `app/page.tsx` |
| `schedule()` mutated the caller's shortlist | It works on copies | `lib/scheduler.ts` |
| Budget estimate counted the airport → hotel fare but not hotel → airport | Both are counted | `lib/scheduler.ts` |
| Earlier restaurant picks weren't rechecked after a reschedule; stale picks blocked valid ones | One shared rule, `mealMisfit()`, rechecks picks; only current slots count as "used" | `lib/scheduler.ts`, `lib/planner.ts` |
| Opening hours drifted an hour on the **server's** daylight-saving days | Minutes are read from date fields instead of timestamp differences | `lib/hours.ts` |
| Page text was black on dark in dark-mode browsers | Explicit colors and `color-scheme: light` | `app/globals.css` |

### 2. Scheduler: estimates first, then real transit (new `lib/verify.ts`)

The scheduler still plans with **estimated** travel times. Calling real transit for every candidate order would take minutes and cost nothing in tokens, but would be far too slow. What changed is how a mismatch with reality is handled:

1. **`start_kind` on draft stops.** `"fixed"` means a booked start the traveler must make. `"not_before"` means only "don't start before" (opening times, meals, waits). Only fixed starts can be "missed". Most of the old false errors came from holds being treated as appointments. If `start_kind` is missing, the stop counts as fixed, so the old agent flow and saved samples behave as before.
2. **`verify()` closes the loop.** It runs the real check, and if there are errors it reschedules **once** with the travel times just observed. It also scales the estimate for unseen legs by the median of real time ÷ estimate across observed transit legs, clamped to 0.6–1.8×. It keeps whichever plan scores better.
3. **Last resort:** on days that still fail for a reason a shorter day can fix (`missed_start`, `day_too_long`, `misses_flight`, `closed`), one "nice" stop is dropped. Which one is decided by `dropCandidate()`:
   - a closed stop first
   - for a missed start, a stop *before* the late one
   - otherwise, the stop whose removal frees the most time (visit length + the extra travel it adds)

   Must-sees and meals are never dropped.
4. Anything still broken is listed as `could not fix automatically: ...` rather than hidden.

This means at most 3 real checks each time `verify()` runs, the same as the old fix loop.

### 3. Claude API cost

- Effort defaults to `low` (it was `medium`). **Not measured yet.** Do one real run on the new defaults to get a baseline before tuning further.
- The tool list is built once and is identical across trips: fixed `web_search` limit of 6, no per-trip `user_location`. That way the cached prompt prefix can be reused.
- The prompt asks the agent to run independent searches in the same turn, which means fewer turns. Each turn re-sends the whole conversation.
- Notable sights near the destination (ones with Wikipedia/Wikidata links) are looked up before the agent starts and listed in the first message.
- Replans list only the plan's own places, not the whole registry (Boston had 103).
- `UsageTotals` logs tokens and approximate cost per run.

### 4. Map and itinerary

- Light base map by default (`light`/`streets`/`satellite` toggle) and colorblind-safe day colors (Okabe-Ito).
- Solid routes with white edges and direction arrows. In the all-days view, days are drawn slightly side by side so overlapping routes stay visible.
- Stops are clickable markers numbered in visiting order, matching badges in the itinerary. Meals are ring markers. Markers on the same spot fan out.
- **Interactions:**
  - hover a route or marker (all days) → that day comes forward, the others fade
  - click a stop or route on the map → highlights and scrolls to it in the itinerary
  - click a stop or move in the itinerary → the map zooms to that step
  - single-day view: a step-through bar (‹ › or arrow keys, Esc to clear) walks through the day one move at a time
- Legend under the map.
- The data shaping is in `lib/mapData.ts` (pure, tested); `components/TripMap.tsx` only renders.

### 5. Saved trips (Supabase)

Trips are now saved on the server, so they survive a reload. This is also the groundwork for the planned MCP server (an outside agent edits a trip and the website shows it) and for expense tracking.

**One-time setup for a new Supabase project:**
1. In the SQL Editor, run `supabase/migrations/0001_trips_and_expenses.sql`. It is safe to run again.
2. Under Authentication → Sign In / Providers, enable **Anonymous sign-ins**.
3. Put `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` in `.env` (see `.env.local.example`). Without them the app still plans trips; it just shows "saving is off".

**How it works:**
- Each visitor is signed in anonymously the first time. The session lives in the browser, so trips belong to that browser until real accounts exist.
- The browser only signs in. All reads and writes go through `/api/trips` (GET list, POST create) and `/api/trips/[id]` (GET, PUT, DELETE), which check the visitor's token.
- `lib/store.ts` is the only code that touches the database. It uses the secret key and filters every query by the user. Row-level security in the SQL is a second lock, so even the public key can't read someone else's trips.
- The secret key is only imported through `lib/supabase/server.ts`, which uses `server-only`, so importing it from browser code fails the build. The build was checked to make sure the key is not in the browser bundle.
- **Autosave:**
  - A new plan (from the form or a sample) creates a trip titled "Destination, start date".
  - Removing a stop, rescheduling or replanning updates that same trip.
  - Opening a saved trip does not save.
  - Saves run one at a time (`components/useSavedTrips.ts`).
- **Conflicts:** every trip has a `version`, and a save only applies over the version the client last saw. A stale save gets **409** with the current version, and the page offers "reload latest". So two tabs, or the website and an agent, can never silently overwrite each other.
- Bodies are validated with zod (full intake, top-level plan shape) and capped at 4 MB. `/api/trips` has its own rate limit (`TRIP_REQUESTS_PER_HOUR`, `TRIP_MAX_CONCURRENT`).
- The `expenses` table (amount, currency, category, day, stop, receipt path), with the same owner-only rules, already exists for the upcoming expense tracking. Nothing uses it yet.

## Internal API changes (if you have code on top of `main`)

| Before | After |
|---|---|
| `evaluatePlan(intake, draft, registry, log, keepApart)` | `evaluatePlan(intake, draft, registry, { log, keepApart, signal })` |
| `schedule(intake, list, registry, previous, fixedMeals)` | `schedule(intake, list, registry, { previous, fixedMeals, feedback })` |
| `verify()` in `lib/planner.ts` | `verify(intake, list, draft, registry, { log, meals, signal })` in `lib/verify.ts`, returns `unresolved` too |
| `runPlanner/runAgent(intake, emit, prior)` | `(intake, emit, prior, signal)`; the `Prior` type is in `lib/types.ts` |
| `haversineKm` defined in `lib/geo.ts` | Lives in `lib/distance.ts` (safe for client code); `geo.ts` re-exports it |
| Travel-time guesses spread across files | `estimate.*` in `lib/rules.ts`, shared by the scheduler and checker |
| `DAY_COLORS[i]` | `dayColor(i)` in `lib/colors.ts` (new palette) |

New files: `lib/verify.ts`, `lib/limits.ts`, `lib/mapData.ts`, `lib/distance.ts`, `vitest.config.ts`, `tests/*`. For saved trips: `lib/store.ts`, `lib/auth.ts`, `lib/supabase/server.ts`, `lib/supabase/browser.ts`, `components/useSavedTrips.ts`, `app/api/trips/route.ts`, `app/api/trips/[id]/route.ts`, `supabase/migrations/0001_trips_and_expenses.sql`.

The page's `Plan` now carries the `intake` it was made for. Edits, saves and checks use that intake, not whatever the form holds at the moment.

## What was checked, and what wasn't

**Checked:**
- `npm test` (51 passing), `tsc`, `eslint`, `next build`
- In the browser with the Boston sample: map rendering, day focus, the stepper, the list ↔ map link, removing a lunch kept its museum, and **dev: reschedule** passed the first real check with 0 errors.
- Saved trips, against the real Supabase project:
  - the sample saved as a new trip
  - removing a stop updated that trip (no duplicate)
  - after a page reload, the trip reopened from "my trips" with the edit intact
  - a stale save got 409, a request with no sign-in got 401, and an unknown id got 404

**Not checked:**
- A real `plan trip` run with Claude. There was no API key in the dev environment, so the new prompt, low effort, notable-sight preloading and cost logging haven't run end to end.
- The rate limiter is per server process. A multi-instance deployment needs a shared store (e.g. Redis).

## Still open

- **Expenses:** the table exists, but nothing reads or writes it yet.
- **Measure cost:** compare Opus `low` vs `medium`, and try Sonnet 5.5, on a set of 20–30 saved trip requests. The checker's error count works as a free quality score.
- **Parked:** restaurant picking with a rating system. Intentionally not started; do it after the app is stable.
