# Future plans

Ideas for after the final project: bigger than a fix, not scheduled yet, worth keeping. Each one says what it is,
why it matters, what the app already has to build on, a rough design and the open questions. Near-term work lives in
`HANDOFF.md` ("What to build next"); open problems and planned fixes in `NOTES.md`.

## A traveler profile that learns from past trips

*Added 2026-12-02. **Status:** an MVP is built (same day): the profile is worked out from saved trips each time, with no
new table, read by the planner and MCP `start_trip`, and shown read-only on the Profile page. Since then it counts only the
traveler's own choices (`by: "traveler"`) and keeps their own words (`asks`), and has a full page at `/account/learned`.
Not built yet: editing or forgetting single lines, and a stored summary. See `HANDOFF.md`.*

### The idea

Every trip teaches the app something about its traveler: the sights they removed, the ones they fought to keep when
a day ran late, what they actually spent money on, the pace they asked for and then changed. Today all of that is
forgotten when the next trip starts. The planner only knows the new trip's form (`interests`, `pace`, `getAround`,
budget) and has to guess the rest again.

A traveler profile would collect those signals after each trip, turn them into a short, readable picture of what the
traveler likes, dislikes and prefers, and give it to Claude at the start of the next plan. The second trip should feel
like the app already knows you; the fifth should rarely need a removal.

### Why it matters

- **The planner's picks get better without a bigger model.** Most of what makes a plan "wrong" for someone (too many
  churches, museums they never stay long in, mornings they always start late) is personal, not a lack of
  intelligence. A few lines of context fix it more cheaply than a larger model would.
- **It is what a chatbot cannot do.** The grading asks what the app adds beyond a plain chatbot. A chatbot forgets
  between conversations. An app that remembers what you did on your last trips, not just what you said, is the
  difference.
- **It cuts cost.** Fewer revisions per plan means fewer `edit_trip` rounds through Claude (see the team priority on
  model cost).

### What the app already records

| Signal | Where it lives now | What it says |
|---|---|---|
| Sights removed from a plan | `draft.state.rejected` on each trip (the remove button and MCP `remove_stop` since 2026-12-02; restaurants swapped out before that) | "not for me", strongest when removed before the trip starts |
| Sights kept on their day when running late | `draft.state.list.items[].priority === "must"` after a re-plan choice (`applyChoices`, `lib/live.ts`) | "I really wanted this" |
| Sights left out on purpose when running late | `rejected`, from the same choices | "nice, but not worth the time" |
| Typed revisions | `prior.instruction` sent to the planner (`lib/planner.ts`); not stored after the run | the traveler's own words: "less museums", "more food markets" |
| Day settings | `draft.state.list.days` (`start`, `end`, `pace`) | late starts, early nights, a slower pace than they first picked |
| Running late, and how often | the re-plans kept (`DaySetting.done`/`from` in saved days) | the planned pace is too tight for them |
| What they spent on | expenses by `category` (`lib/money.ts`, migration 0001) | food vs. sights vs. shopping, for real, not as planned |
| The form itself | `trip.intake` (`interests`, `pace`, `getAround`, `maxWalkMin`, budget) | what they say they want, trip after trip |
| Hotel picks | `intake.hotel`, "Choose your base" (`lib/hotels.ts`) | how central they like to stay |

Gaps: plan edits are not in the trip's history (`trip_activity`, migration 0005, records money and people only), so
*when* a sight was removed (before the trip or on the day) is lost; typed revisions are not stored at all; a removal
carries no reason.

### A rough design

1. **Record plan edits as events.** Add plan actions to `trip_activity` (`sight_removed`, `sight_kept`,
   `sight_left_out`, `day_changed`, `revision_asked` with its instruction), written by `lib/store.ts` like the money
   events. Each one keeps the place's kind (`tourism=museum`, `leisure=park`, ...), area, planned length and whether
   it happened before or during the trip. This is the raw material, useful on its own for History too.
2. **Build the profile without Claude.** After a trip ends (the Wrap up phase in `lib/prepare.ts`), a pure function
   turns that trip's events into counts and leanings by place kind, time of day, pace, walking and spending:
   "removed 4 of 5 churches", "kept every market", "started after 10:00 on 3 of 4 days", "spent 2x the plan on food".
   Recent trips weigh more than old ones, and one strong signal never outweighs many weak ones.
3. **Summarise it in plain lines.** The profile is stored as structured counts plus a handful of short sentences
   ("Prefers markets and food halls to churches. Likes late starts and a relaxed pace. Stays long in art museums.").
   The sentences can come from rules; one cheap Claude call per finished trip is an option if the rules read badly.
4. **Give it to the planner.** `runPlanner` adds the profile to its first message, next to the trip request, as
   background the trip's own form overrides ("this trip asks for museums" wins over "usually skips museums"). It costs
   a few hundred input tokens per plan. The scheduler could use it too: the traveler's real pace and start time as
   defaults.
5. **Let the traveler see and change it.** A "What Voyagent knows about you" section on `/account`: each line with
   where it came from, a way to correct or delete it, and a switch to turn learning off. Nothing about a trip feeds the
   profile of anyone but its owner.

### Privacy and the project's rules

- A new `traveler_profiles` table, one row per user, read and written only by `lib/store.ts` and filtered by the user,
  with row level security like the other tables. Deleting the account deletes the profile.
- Shared trips: a member's edits shape the member's profile only if they choose to, never the owner's.
- The profile is about places and habits, never about payments between people or anything from receipts.
- Testing must not call Claude without the owner's OK: step 2 is pure and testable with fixtures; step 4 can be
  checked with a mocked planner, then one approved real run comparing plans with and without a profile.

### Open questions

- How to tell "did not like it" from "ran out of time": a sight left out while running late is weaker evidence than
  one removed a week before. Ask for a reason with one tap ("not interested", "no time", "closed")?
- How fast should it forget? A traveler with kids this year may not be the same traveler next year.
- Group trips: whose profile counts when four people plan together?
- Restaurants: picks without ratings are a weak signal; this connects to the parked restaurant-ratings idea.
- How to show it worked: count removals and revisions per plan, before and after a profile exists, over the bench
  trips (`npm run bench`) and real use.

## True push reminders (leave-now with the page closed)

*Added 2026-12-02. **Status:** not built. The in-page reminders are (`lib/leaveNow.ts`, `components/LeaveNow.tsx`):
a banner and a browser notification at each leave-by time, but only while the Today page is open.*

### The idea

A traveler puts the phone away. At 13:52 it buzzes: "Leave now for the Museum of Fine Arts: Green Line E toward Heath
Street, 18 min". That needs the reminder to come from the server, not from a page that has to stay open.

### What it would need

- **A service worker** (`public/sw.js`, registered from the Today tab) with a `push` handler that shows the notification
  and a `notificationclick` handler that opens `/trips/[id]/prepare`. On Android, Chrome can only show notifications
  from a service worker anyway, so the in-page `new Notification` would move there too.
- **Web Push keys (VAPID)**: a key pair in the server's settings (`.env.local.example`: a public key for the browser, a
  private key only on the server), and the `web-push` package (or a few lines of signing) to send.
- **Subscriptions stored per user and device**: a table `push_subscriptions` (user, endpoint, keys, created, last
  used), through `lib/store.ts` with row-level security like the rest, removed when the push service answers 410 Gone
  and when the traveler turns reminders off.
- **Something that runs at the right minute**: a scheduled job (Supabase `pg_cron` calling an Edge Function, or a
  Vercel cron every minute) that finds rides leaving in the next minute on trips under way and sends their pushes. It
  needs each saved trip's legs with times and the trip's time zone (`evaluation.days`, `evaluation.timezone`), the same
  `leaveAlert` rules on the server, and a record of what was sent so nothing goes out twice.
- **Keeping up with changes**: a kept "Running late" re-plan or an edit changes the leave-by times; the job reads the
  saved plan each minute, so it follows them, but "On my way" would have to be saved too (now it is only in the page).
- **iPhone**: Web Push works only for a site added to the home screen (iOS 16.4 and later), so the app needs a web
  manifest and a line telling iPhone travelers to add it first.

### Open questions

- Who gets the reminder on a shared trip: everyone on it, or only the people who turned it on (likely the latter).
- Whether "late" should also be pushed, or only "Leave now" (a second buzz may be more annoying than useful).
- Quiet hours and a per-trip off switch.
- The dev clock: the server's pretend date exists (`requestToday`), but a pretend time of day does not; the job would
  need its own way to be tried in development.

## Location-aware leave-now reminders

*Added 2026-12-02. **Status:** not built. Today's leave-now reminders (`lib/leaveNow.ts`) are clock-only: "late" means
the leave-by time passed and the traveler has not pressed "On my way". Builds on the push reminders above for the
page-closed case.*

### The idea

The phone knows where the traveler is, so the reminder can know too. Still at the museum with 5 minutes until the
train and the station 12 minutes' walk away: "Leave now, you will miss the 14:05 otherwise", or straight to "Re-plan
the rest of today". Already walking toward the station: no nagging, and "On my way" ticks itself. Left early: the next
stop's warning can come sooner.

### What it would need

- **The browser's location**, asked for with a button (never on page load), only during the trip and only on Today:
  `navigator.geolocation.watchPosition` with low accuracy (cell and wifi are enough for "still at the museum"), stopped
  when the page is hidden. Kept in the page only, never sent to the server or saved, unless push needs it (below).
- **Where the traveler is against the plan**: the distance to the stop they should be at and to the ride's start
  (the places' coordinates are in the registry), and a live walk time from there (`lib/routing.ts`, or a straight-line
  estimate at walking pace with the project's walk factor) to tell "still on time" from "will miss it".
- **Pure rules in `lib/leaveNow.ts`**, tested: "left" when more than about 150 m from the stop and moving toward the
  next one (this replaces "On my way"); "will miss it" when the walk from here is longer than the time to departure;
  never late for the ride back to the hotel, as now.
- **With the page closed**: needs the push reminders above, plus the position reaching the server (a background
  location permission on Android; on iPhone a web page cannot get one, so there it stays page-open only). This is the
  costly part, and the privacy one.
- **A /dev shortcut**: a pretend position next to the dev clock (the dev drawer), "at the stop" / "on the way" /
  "far away", so it can be seen without walking around.

### Open questions

- Whether the gain is worth asking for location at all, or whether the page-open version is enough for the demo.
- Battery: how often to read the position (every minute near a leave-by time, rarely otherwise).
- Privacy wording for the permission prompt, and what a shared trip's other travelers see (nothing, most likely).
- Indoors and underground the position is poor: fall back to the clock-only rules when accuracy is low.
