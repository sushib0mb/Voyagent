# Open problems and planned fixes

Working notes for the planner. `BRANCH_NOTES.md` describes what a branch changed; this file is what is still wrong and how we plan to fix it.

## Fix plan: no free time unless the traveler asks (2026-11-22)

### Goal

A planner plans. Every day is filled from its start to its end, and free time appears only where the traveler asked for it, for example "free afternoon on day 2" through a day setting. Success is measured as 0 idle hours across the bench trips (`npm run bench`), while errors, lost meals and the revision tests stay at 0.

### What the bench shows today

Over the 9 bench trips there are about 29 idle hours. They are of two kinds.

- **Shortage gaps:** the shortlist has too little in it. Tokyo packed offers 23 h of sights for 34 h of room and waits 15:29 to 19:30 before dinner on Dec 3.
- **Arrangement gaps:** there is enough, but not open at that hour or not in that area. Boston packed has more sights than room (28 h for 27 h) and still waits 74 minutes before dinner. Bangkok normal waits 95 minutes before Chinatown, which is pinned to the evening, because the stop before it ended at 15:25.

There is also a blind spot. On the departure day the traveler leaves for the airport hours early (Tokyo Dec 5: last stop ends about 14:15, the traveler must be at Haneda by 17:00), and nothing counts it as idle. The same can happen on an arrival day.

### Why it happens: the system as a whole

Each part has a clear job, but nobody owns "how much to plan".

| Part | Its job | What it knows | What it lacks |
|---|---|---|---|
| Claude (`lib/planner.ts`) | What is worth doing | Taste, reviews, the traveler's interests | The shape of the time to fill: which hours, which days, which areas |
| Scheduler (`lib/scheduler.ts`) | When and in what order | Exactly where and when the holes are | Anything to fill them with beyond the shortlist |
| Checker (`lib/checker.ts`) | What is true | Real times and opening hours | Any notion of idle time: it only flags "back at the hotel too early" |

So the current loop is a guess followed by a report. Claude guesses a quantity, the scheduler reports what is left over, and Claude may or may not add more. Four specific weaknesses follow from that.

1. **Quantity is measured in total hours, not in time of day.** The hard minimum (`POOL_FACTOR`) checks that the shortlist's hours cover the trip, but a list of museums and temples cannot fill 16:00 to 19:00 however many hours it has, because they close by then. Late afternoon is a separate demand that nothing checks.
2. **Idle time has four definitions.**
   - The scheduler fills at 60 minutes (`FILL_GAP_MIN`) and reports at 90 minutes (`FREE_GAP_MIN`).
   - The bench counts waits of 20 minutes or more.
   - The checker only knows "back too early" (`day_too_short`).

   None of them count a departure day that ends early.
3. **The day's order ignores idle time.** `roughScore` counts travel and closing times, not waiting before dinner, so it may put the museum last and empty the afternoon.
4. **The fallback fills gaps blindly.**
   - `gapSuggestions` searches only "attraction", "museum" and "park", and treats unknown hours as open.
   - The bench stand-in takes the first hit.
   - Claude is asked to fill gaps but has no web search budget left for it, since all 6 searches are used on restaurants.

### The fix

One idea runs through it: **the scheduler describes the time to fill, Claude supplies things for that time, and nothing ships with a hole.**

#### 1. One definition of idle time (`lib/rules.ts`)

- Add `IDLE_GAP_MIN = 30`. A stretch of 30 minutes or more with nothing planned is idle, wherever it falls:
  - waiting before a sight or a meal
  - getting back to the hotel before the evening window
  - on the departure day, leaving for the airport earlier than the latest sensible time
  - on the arrival day, reaching the hotel with an empty afternoon
- Days with a traveler's day setting (an early end or late start) are exempt within that setting.
- The scheduler, the checker, the bench and the itinerary all use this one rule. `FILL_GAP_MIN` and `FREE_GAP_MIN` are deleted, and the checker's `day_too_short` becomes a special case of it.

#### 2. Tell Claude the shape of the time before it picks (`lib/planner.ts`)

- The first message already has the dates, pace and flights. It now also states the time to fill per day, split into morning, afternoon and late afternoon or evening. For example: "Dec 2 from about 12:30 after landing; Dec 3–4 09:00 to dinner; Dec 5 until about 15:30, then the airport."
- The shortlist rules say to include places that stay open into the evening (markets, shopping streets, viewpoints, night food streets, observation decks). A list of only museums and temples leaves late afternoons empty.

#### 3. Measure supply by time of day (`lib/scheduler.ts`)

- The scheduler already knows each place's opening hours, so it can tell which shortlist items can be visited after 16:00.
- The pool check becomes per day part. Total hours are compared with total time as now, and late-afternoon-capable hours with the late-afternoon time across the trip.
- The report states which part is short: "the shortlist has 2 h of places open after 16:00 for 9 h of late afternoons; add places open in the evening".

#### 4. Arrange for no idle time (`lib/scheduler.ts`)

- `roughScore` counts idle time, including waiting before the dinner hold. Places that stay open late then go last and museums earlier, without special rules.
- The first stop of the day is planned for its opening time, and the traveler leaves the hotel accordingly instead of waiting at the door. The checker departs for the first stop at its hold time minus the ride.
- The existing fill from spares, nearest to the day's stops first, uses the new idle definition, so it also fills departure and arrival days.
- Stretching visits to cover a gap is out. It pads time instead of planning something.

#### 5. Close the loop: Claude fills what is left, the app fills the rest (`lib/planner.ts`, `lib/meals.ts`)

- The schedule report lists each remaining gap with where and when: "Dec 4, 15:30–19:00, near the Seaport".
- Claude fills them, using web search for quality as with restaurants. The search budget grows from 6 to about 10 and is shared between meals and gaps.
- `gapSuggestions` becomes the fallback with a wider net:
  - search terms chosen by time of day: market, shopping street, viewpoint, park and observation deck for late afternoon
  - places with unknown hours ranked below places with known hours
  - the nearest notable place first
- The hard rule changes from "short in hours" to "any idle gap left". `choose_meals` and `finalize_trip` are refused while one remains. If Claude runs out of `schedule_trip` calls, the app fills what is left from the fallback before the final check, so the plan never ships with a hole.
- The checker reports any idle stretch of 30 minutes or more as a warning (`idle_time`), so whatever slips through shows in the final check and in the itinerary.

#### 6. Make the bench prove it (`bench/`)

- The stand-in behaves like the hard rule: it keeps adding from the fallback until no idle gap remains, instead of stopping after two rounds.
- The scorer uses `IDLE_GAP_MIN`, counts departure and arrival days, and reports idle hours split into shortage and arrangement gaps.
- Rebuild the samples (`npm run samples`) once the bench is at 0 idle hours.

### Order of work

1. The idle definition and the bench scorer (sections 1 and 6), so the baseline is honest and includes departure days.
2. The arrangement changes (section 4). Free, and measurable alone.
3. Supply by time of day and the prompt (sections 2 and 3).
4. The loop: gap report, web search for gaps, the wider fallback, the hard rule and the checker warning (section 5).
5. Rebuild the samples, then one paid Claude run to see that Claude fills gaps itself.

### Risks and open questions

- **Pace:** filling the day must not make a relaxed trip feel packed. The pace already sets the day window and the hours to fill; fill means using that window, not adding stops beyond it.
- **Budget:** more stops cost more. When the budget is tight, gaps should be filled with free places (parks, markets to browse, viewpoints, walks), and the budget check should prefer them.
- **Opening-hours data:** many places have no listed hours. Ranking unknown hours lower helps, but some fills will be guesses; the checker's warnings stay the safety net.
- **Run cost:** extra web searches and possibly one more scheduling round per real run. The bench measures quality for free; one paid run then checks the cost.

## Idea: fill the map while the trip is planning (2026-11-22)

### How the map is drawn now

- While planning, `/api/plan` streams only `log` events, then one `result` event at the end with the final draft, the real-transit evaluation and the registry.
- The page renders `TripMap` only once that result arrives, so there is no map during the run.
- `buildMapData` in `lib/mapData.ts` turns the evaluation into route lines and stop markers:
  - real ride shapes from Transitous, or straight lines for estimated legs
  - numbered markers in each day's color
- `TripMap` puts the lines in one GeoJSON source and redraws on change. It re-fits the camera on every data change, which would jump around during a live run.

### What could appear live

| Moment in the run | What is known | What the map shows |
|---|---|---|
| Setup | Destination, hotel, airports | Center the map, hotel and airport markers |
| Claude searching | Each place found | Faint pins for candidates |
| Each `schedule_trip` | A full draft: days, order, estimated times | Numbered stops in day colors, dashed straight lines between them; the map rearranges as Claude changes the list |
| `choose_meals` | Chosen restaurants | Meal markers |
| `finalize_trip` | Each leg as the real check routes it | Each dashed line turns into the real transit route |
| Result | The final plan | Today's map |

### What it takes

1. New `StreamEvent` types: `places`, `draft` (after each schedule) and `leg` (each leg as the real check routes it). `evaluatePlan` already has a `log` hook; a per-leg callback sits beside it.
2. A preview builder that turns a draft into the evaluation shape the map already draws (stops plus straight lines), so `TripMap` and `buildMapData` are reused almost unchanged.
3. Page changes: show the map at the first useful event and update it as events arrive.
4. Map changes:
   - fit the camera once, then zoom out only when new places fall outside the view
   - estimated legs dashed, real ones solid
   - stepping through a day off until the plan is done
5. A dev replay button that plays back a saved run's events, since the sample buttons never stream. This makes it testable without paid runs.

### Cost and size

- No extra Claude calls or tokens, and no extra map or transit lookups. The map only shows data the run already produces.
- A few hundred KB more on the stream per run, and a few dozen light map redraws.
- About 200 to 300 lines across the planner, the plan route, the page, the map and a small preview helper, about one session of work. The scheduler's logic is untouched.

### Order

1. Drafts first: the map fills in as soon as the scheduler places the days. Most of the visual payoff for the least work.
2. Then leg-by-leg real routes, so dashed lines turn solid during the final check.

## Other known issues

- `split_area` warnings (13 over the bench trips), mostly areas with more than one day of sights, such as Bangkok's old town. These splits are legitimate, so the warning may need a softer wording or a size check.
- Not yet tested in a real Claude run: `edit_trip` revisions, the too-short-shortlist refusal, restaurant picks anchored to sights, and the `low` effort default.

## Revisions fill the time they free (2026-12-02)

- A typed revision that frees time (shorter visits, removed stops) now has to add sights near the free time before meals and the final check, the same rule as a new plan (`tooThin` in `lib/planSession.ts`). Claude sets `keep_free_time` on `edit_trip` only when the traveler asked for the time to stay free. The planner prompt treats a broad request as a replan of the days it touches.
- Not yet tried in a real Claude run: whether Claude adds good sights in its first edit, and how many of the 4 `edit_trip` calls it needs.
- The free edits (MCP `remove_stop`, the website's remove button, `/api/revise`) call no model, so they still only fill from spares already on the shortlist.

## Removing a sight fills the time it frees, for free (2026-12-02)

- When removing a sight leaves free time and the shortlist is short (`pool.short` and `gaps`, the same test as `tooThin`), `buildTrip` with `fillSights` searches the free map data around the stop before each of the 3 largest gaps (museum, attraction, park, gallery, viewpoint) and adds the best as "nice" extras: notable or with a website first, then nearest, readable names only, never one already on the trip or rejected. Visit length comes from the kind (`visitMinutes`). Then the days are arranged again, so the scheduler decides where they fit.
- A removed sight now goes on `rejected`, so the fill never brings it back.
- On for the website's remove button and MCP `remove_stop` (which takes `keep_free_time` to skip it); off for every other free edit and for the planner, where Claude fills the time itself.
- Open: entry prices are unknown (counted as 0); the search costs up to 15 Nominatim requests per edit; not yet tried against the real map search.
