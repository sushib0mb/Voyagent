# Handoff: the whole trip, before, during and after (December 2026)

For the next developer picking up Voyagent. It covers what is merged into `main` as of 2026-12-02: what exists now, how
to set up and test it, what was never tested, the decisions still open, and what to build next. `CLAUDE.md` has the
project's architecture and rules; `BRANCH_NOTES.md` has the per-branch detail (newest first); `DEPLOY.md` is the
deployment guide; `NOTES.md` holds older open problems and planned fixes.

## What the app does now

Voyagent plans a trip (a Claude agent picks places, a deterministic scheduler arranges days, a checker validates
against real transit, hours and budget). Everything after planning works without Claude, so it costs nothing to use.

### Added in the latest round (December 2026)

| Area | What it does | Main files |
|---|---|---|
| Trip phases | The trip's second tab follows the date in the trip's time zone: **Prepare** before the trip, **Today** during it, **Wrap up** after it. Every tab shows one "Next" step in the trip's head. Plan problems are named in the traveler's words with their day ("Fix a problem on day 2: ... is closed when you would be there"). History now sits under People. | `lib/prepare.ts`, `components/Prepare.tsx`, `components/TripPageHead.tsx`, `store.facts` (`GET /api/trips/[id]?only=facts`) |
| Before-trip help | On Prepare: sights to book ahead with a "book by" date, entry rules and good-to-know facts per country (money, plugs, tipping, emergency number, transit card), a packing list by season, length and activities. Hand-kept tables, no network, no Claude. Ticks are kept in the viewer's browser. | `lib/beforeTrip.ts`, `components/Prepare.tsx` |
| Flights after planning | "Add your flights" on Prepare opens a card on the Plan page (`#flights`); the airports are found again and the first and last days rebuilt for free. | `components/FlightsCard.tsx`, `/api/revise` (`airports: true`), `refreshAirports` in `lib/agent.ts` |
| Hotel help | When no hotel was given, "Choose your base" offers three hotels near the plan's sights, ranked by average transit minutes to them; picking one rebuilds the plan for free. No prices or ratings (the free map data has none). | `lib/hotels.ts`, `lib/hotelSearch.ts`, `components/ChooseBase.tsx`, `app/api/hotels` |
| Live trip | During the trip, Today shows the day as a live timeline: now, next stop with the line and leave-by time, what is left. "Running late by 15/30/45/60 min · Re-plan from now" rebuilds the rest of today from where the traveler is (stops already made stay as they happened), shown as a preview and saved only on "Keep". Every sight from today on that the re-plan moved to another day or left out of the trip (a later day can lose one of its own to make room) is listed first, under "Moved or left out", each with a menu: keep it on its day, move it to another day still ahead, or leave it out. "Re-plan with my changes" runs again with those choices (a sight given a day is held to it as a must-see; one left out is rejected), so the traveler decides what is delayed and what is deleted. | `lib/live.ts` (`planCuts`, `applyChoices`), `components/TodayLive.tsx`, `DaySetting.done` / `DaySetting.from` in the scheduler |
| Traveler profile (MVP) | What the traveler's own saved trips show, worked out on the fly with no new table: kinds of place removed at least twice (and as often as kept) or chosen by the traveler themselves (`by: "traveler"`: added or moved over MCP, kept when a day ran late; the planner's must-sees do not count), what they said in their own words (`asks`: typed changes on the website, the `said` reason on MCP edits), late starts, early ends, slowed days, running-late days, the usual pace and way of getting around, and the sights seen on trips that are over. A new plan's request carries these lines to the planner as background the request overrides ("already visited" only for a trip back to the same city); MCP `start_trip` tells the agent the same. The traveler's words (and the trip form's interests) are sorted into kinds of thing (`topicsOf`: museums, food, churches and so on, more or less of each), never quoted back on the page; the planner still reads the latest words themselves. The Profile page shows a summary of three rows (Likes, Skips, Habits) linking to `/account/learned`, which has every line, the words with their topics, the counts per kind of place and the places visited. `/dev` "Two past trips for the profile" saves Boston and Tokyo as finished trips to see it. | `lib/profile.ts` (pure), `lib/travelerProfile.ts`, `store.profileTrips`, `app/api/profile`, `components/TravelerProfile.tsx`, `lib/devPastTrip.ts` |
| Leave-now reminders | On Today, a banner over the timeline as a ride's leave-by time nears: yellow "Leave in N min" (10 min ahead, 5 for a walk), black "Leave now" at leave-by, red "You are N min late" with "Re-plan the rest of today" for 30 min after (Running late with that delay rounded up to 5, from where the traveler still is: the stop they have not left, not the ride the plan puts them on). "On my way" hides it for that ride. The ride back to the hotel warns but is never late; a leg under 2 min never warns. "Remind me when to leave" asks for notification permission (only from the button) and sends a browser notification at leave-by, only while the Today page is open (no push server); the opt-in is kept in this browser. Play the trip's traveler keeps to the plan, so it shows the warnings but not "late". `/dev` "See a condition: leave-now reminders". | `lib/leaveNow.ts`, `components/LeaveNow.tsx`, `components/TodayLive.tsx` |
| Play the trip (demo) | Development only (`#play` on Today, the dev box, or `/dev`): runs a day on a fast clock, the map dot moves along each ride, and a late bus triggers the re-plan so an audience sees it happen. A player (step arrows, a marker for the late ride on its time scale) shows only to developers and hides with the dev box. Changes nothing unless "Keep" is pressed. | `components/TodayLive.tsx`, `lib/live.ts` |
| Revisions fill the time they free | A typed revision ("cut museum time", "slow down day 3") is a replan around the change: time it frees must be filled with new sights before `choose_meals` and `finalize_trip` are allowed, unless `edit_trip` sets `keep_free_time` because the traveler asked. The refusal stops once the `edit_trip` calls run out, so a run never gets stuck. Broad requests are replans of the days they touch. | `lib/planSession.ts` (`tooThin`, `THIN_REVISION`), `lib/planner.ts` (prompt), `tests/planSession.test.ts` |
| Mark as paid | Each settle-up line ("Sam pays Alex 40") has "Mark as paid"; the person who received it confirms it from their account; whoever recorded it (or the owner) can undo it. Balances count the payments made. Needs migration 0006. | `lib/settle.ts`, `lib/store.ts` (payments), `app/api/trips/[id]/payments/**`, `components/Expenses.tsx` |
| Close the trip | A shared trip is **settled** once everyone's balance is zero and every recorded payment is confirmed by whoever received it. Worked out from the data each time (no column, no migration), so an expense added, changed or removed afterwards simply opens it again, with the payments still owed shown as usual; an expense with no payer keeps it open. Shown on Money (heading "Settled" and a green line, or "waiting for a payment to be confirmed"), on Wrap up and in the head's next step ("Settled: download the final split"), on My trips for trips that are over ("Over · settled" / "Over · not settled", three batched reads in `GET /api/trips`), and as the first line of MCP `settle_up`. **Download the split (CSV)** on Money, built in the browser: every expense (date, what, category, amount, currency, paid by, shared by), each person's totals and balance, the payments with their status, and what is still to pay; UTF-8 BOM for Excel, CRLF, quoted cells, and text cells starting with = + - @ prefixed with ' so a spreadsheet never runs them. `/dev` "A settled trip" records and confirms every payment on the picked trip and opens Money after the trip. | `lib/closeTrip.ts` (pure: `closing`, `splitCsv`), `components/Expenses.tsx`, `lib/prepare.ts` (`settleItem`), `store.facts` / `store.settleStates`, `lib/mcp/server.ts` |
| MCP as the main way in | `start_trip` asks the same questions as the website form (from one list, `lib/intakeQuestions.ts`), by elicitation when the client can, otherwise it returns the open questions. Edits over MCP (`remove_stop`, `move_to_day`, `add_stop`, `set_day`, `budget_options`/`fit_budget`, `hotel_options`/`choose_hotel`) rebuild for free and say what moved. Spending and settling up over MCP too: `list_expenses`, `add_expense`, `edit_expense`, `delete_expense`, `settle_up`, `record_payment`, `confirm_payment`, `undo_payment`, through the same store functions and rules as the Money tab (members included; `store.agentUser` names the token's owner in History). | `lib/mcp/server.ts`, `lib/intakeQuestions.ts`, `lib/changes.ts` |
| Dev conditions | A small yellow DEV pull tab on the right edge of every page (development only) opens the dev drawer: pretend date (the trip's days on a trip page) and time, a reset, a link to `/dev`, and Play the trip on Prepare/Today; it starts folded, and the player shows only while it is open. `/dev` "See a condition": pretend dates and times of day (before, during day 2 at 11:30, after), over budget, a shared expense, booking deadlines ahead or passed, summer and wet-season samples, hotel help, Play the trip. | `lib/devClock.ts`, `components/DevTools.tsx`, `components/DevBar.tsx` |
| Presentation polish | Landing text written for travelers; Prepare grouped into to do, done and lists; My trips as a list or cards; a shorter guest sign-in; a site footer (not inside a trip); a README with screenshots (`docs/screenshots/`), a Tokyo tour and a diagram of how a plan is made. | `app/page.tsx`, `components/Prepare.tsx`, `app/trips/page.tsx`, `components/SiteFooter.tsx`, `README.md` |
| Cleaner Plan page | Only real problems get a footnote mark; estimated ride times show a "~". Save and Cancel are a matched pair of real buttons everywhere. | `components/Itinerary.tsx`, `app/globals.css` (`.btn-secondary`) |

### From the earlier round (still current)

| Area | What it does | Main files |
|---|---|---|
| Live updates | An open trip page reloads when the trip is saved elsewhere (e.g. by the user's agent over MCP): Supabase Realtime push plus a light version check. | `lib/liveTrip.ts`, `lib/supabase/browser.ts` (`watchTrip`) |
| Budget | Covers sights, tickets, local transport, a rented car, shopping and other; **not meals, lodging or flights**. Changeable in place without re-planning. When heading over budget, the rest of the trip can be rebuilt without some paid sights (free). | `lib/checker.ts`, `lib/money.ts` (`fitBudget`, `leaveOut`), `components/BudgetEditor.tsx` |
| Expenses | Per trip, by day, with receipt photos (private storage, 1-hour signed links), categories, a donut, spending vs. plan, and the after-trip recap. | `components/Expenses.tsx`, `lib/money.ts` |
| Sharing | Invite links (`/join#inv_...`, 14 days, revocable, hash only). Members see the plan and manage expenses; only the owner changes the plan, budget and sharing. | `components/People.tsx`, `lib/invites.ts`, `lib/store.ts` (`access`, `membership`) |
| Splits and settle-up | People with or without an account; "Paid by" and "Shared by"; each person's balance and the fewest payments that clear everyone. | `lib/settle.ts` |
| History | Every change to expenses, receipts, people, members and payments, with who and when. | `trip_activity`, `components/History.tsx` |
| Accounts | Guests, password and Google sign-in, name, email and password changes; a sign-in link for another account is never used without asking. | `components/AccountPanel.tsx`, `components/SessionSwitch.tsx`, `lib/account.ts` |

## Setting up

1. `npm install` (this also turns on the shared git hook, see Rules), copy `.env.local.example` to `.env.local` and fill
   in the Supabase URL, publishable key and secret key (and an Anthropic key only if the server should pay for plans).
   Never commit it or print it.
2. **Run every file in `supabase/migrations`, in order, in the Supabase SQL Editor** (`0001` to `0006`; each is safe
   to run again). The project's database has `0001` to `0005`; **`0006_payments.sql` (Mark as paid) still needs to be
   run**. Until it is, the Money tab says so and payments cannot be recorded; everything else works.
3. Supabase dashboard: Authentication, URL Configuration, Redirect URLs: `http://localhost:3000/account` and
   `http://localhost:3000/join` (plus the deployed site's, see `DEPLOY.md`). Google sign-in is off in the project.
4. `npm run dev`, then `/dev` loads sample trips without calling Claude.

## Testing

- `npm test` (312 tests, no network), `npx next typegen` then `npx tsc --noEmit`, `npx eslint .`, `npx next build`. All
  pass on `main` as merged.
- **Never run real Claude plans without the project owner's OK**: they cost money. Nothing added in this round calls
  Claude.
- Conditions that depend on the date, the budget or sharing have shortcuts on `/dev` "See a condition". Sharing still
  needs two real accounts (a normal window and a private one).
- **Several dev servers at once:** sessions that work in `.claude/worktrees/*` run their own dev servers inside this
  folder. If `localhost` starts reloading over and over, stop the extra servers and restart the main one (its file
  watcher can get stuck). `tsconfig.json` already leaves `.claude` out.

### Checked in a browser

The Prepare / Today / Wrap up tab names and items on pretend dates; named plan problems linking to their day
(`#day-N`); the flights card from `#flights`; Choose your base; the live view at 11:30 on day 2, Re-plan from now, and
Play the trip with the late bus (Keep and Discard); before-trip help on Boston (book-by date, US entry, CharlieCard,
winter packing, ticks surviving a reload); a shared expense's settle-up line; Save and Cancel on every inline edit;
running late's "Moved or left out" menus and "Re-plan with my changes" (the `/dev` running-late demo); the traveler
profile from `/dev` "Two past trips" (the Profile summary, `/account/learned`, phone width); the DEV pull tab and
drawer on `/`, `/trips`, a trip's Plan and Prepare pages and at phone width. From the earlier round: live updates, the plan layout on desktop and phone, expenses, budget re-plan, invite page,
History.

### Never tested end to end (do these first)

- **Mark as paid** after running migration 0006: record, confirm from the payee's own account, undo.
- A second account joining through a link, then adding expenses as a member and seeing them in History.
- The "Switch accounts?" prompt; a real sign-up with email confirmation; email change; Google sign-in.
- A stored receipt photo and its signed link; a phone camera (HEIC) photo; the recap with a real past trip.
- A real deployment (`DEPLOY.md`), and an edit from Claude Desktop over MCP showing up live.
- Live trip on a car trip, on the arrival or departure day with flights, and on a trip whose plan has no saved state.
- Before-trip help for Tokyo and Bangkok in the browser (covered by tests only).
- The traveler profile in a real Claude plan (needs the owner's OK): does the planner lean away from what the lines say
  the traveler skips, and keep to the request when it asks for it anyway. Trips saved before `by` and `asks` existed teach
  only removals and day settings. A typed revision through an agent's own planning tools (not the edit tools) records no
  words, and the website has no add or move button yet, so there "chosen by you" comes only from running late.
- Revisions filling the time they free, in a real Claude run (needs the owner's OK): does the first `edit_trip` add good
  sights, how many of the 4 calls does it use, and is `keep_free_time` set only when asked.
- The MCP expense and payment tools from a real client (Claude Desktop), with a member's token as well as the owner's.
- A real leave-now notification on screen: the in-app browser pane blocks notifications, so the opt-in and the one
  notification per ride were checked with a stand-in `Notification`. Try Chrome on a laptop and on Android (Android
  Chrome may only notify from a service worker: then only the banner shows), and Safari on an iPhone.

## Decisions waiting on the owner

1. **Play the trip in production.** It is development only (`devClockAvailable`). The presentation needs it on the
   deployed site, most simply behind an env flag. Not done until the owner says so.
2. **Review the before-trip tables** in `lib/beforeTrip.ts` before presenting: they are general guidance written in
   December 2026, not live data (entry rules change, ETIAS and K-ETA dates especially).
3. **Run migrations 0006 and 0007** (in that order, SQL Editor): 0006 so Mark as paid works, 0007 so food and
   flights expenses save (until then a food expense is refused with a message naming the file; everything else works).
4. **A teammate decides on the map change.** It is on branch `claude/map-readability-462888` (commit `e5b5614`, pushed,
   not merged): map readability is a team priority, so a teammate chooses whether it is good and merges it themselves.
   To see it, check out the branch, `npm run dev`, `/dev` "Load Boston" (six days), and look at the map in "all days"
   and in one day, on a desktop and a phone, with the light and satellite styles. What changed: all days shows small
   unnumbered pins instead of numbered markers, numbered markers that touch spread apart, walk dots have a white ring,
   and on a phone the map's buttons are one row with the credits folded (details in that branch's `BRANCH_NOTES.md`).
   Questions for them: are the unnumbered pins in all days clear enough, and should days 1 and 6 (both blue) get
   different colours? If yes, merge the branch into `main`; if not, say what to change, or delete the branch.

## Where the rules live

- Only `lib/store.ts` talks to the database, with the secret key. Every query filters by the user: their own rows, or
  a trip they are a member of, checked by `access()` / `membership()` first. Plan and sharing changes are owner-only;
  expenses and payments are owner-or-member; only the payee confirms a payment.
- Row level security mirrors this (`is_trip_member`), which is what Realtime uses.
- Invite tokens and agent tokens are stored only as SHA-256 hashes, and travel in the URL fragment or request bodies.
- **Claude is never a co-author** on commits or PRs: `.claude/settings.json` turns attribution off, `.githooks/commit-msg`
  strips such a line (on after `npm install`), and the "No Claude co-author" GitHub check fails a push that has one.

## What to build next

The presentation needs a demoable story from planning to settling up. Roughly in priority order:

**For the presentation**

1. **Play the trip on the deployed site** (an env flag, see the decisions above), and a short scripted demo path:
   plan (or a `/dev` sample) → Prepare → Today with Play the trip and the late bus → Wrap up with Mark as paid.
2. **Deploy** (`DEPLOY.md`) and run the "Never tested" list above against the real site.
3. **The evidence run**: the planner eval and `npm run bench` numbers for the report (the eval calls Claude: get the
   owner's OK and a cost estimate first).

**The team's standing priorities**

4. **Map readability**: a first pass is on branch `claude/map-readability-462888`, waiting for a teammate to review
   and merge it (see the decisions above).
5. **The estimate-then-verify scheduler**: days are arranged with estimated travel times and only checked against real
   transit afterwards. Handle the case where the estimate turns out wrong more gracefully (no idle gaps, no stops
   dropped without saying why).
6. **Model cost**: the free cuts are merged (about $0.40 to $0.30 per plan, estimated
   with `npm run bench:tokens`; see `BRANCH_NOTES.md`), with `PLANNER_MEALS_MODEL` to move restaurant picks to Haiku
   (about $0.21). Left: the evidence run with `PLANNER_MEALS_MODEL=claude-haiku-5-5` and a cheaper `PLANNER_MODEL`, to
   see whether quality holds (it calls Claude: the owner's OK first), then choose the defaults.
7. **A live map while planning**: show places appearing on the map as the planner finds them.

**Finishing the trip flow**

8. ~~**Close the trip**~~: done (see "Close the trip" above). Left: a payment whose payee has no account can never
   be confirmed, so such a trip stays "waiting" (the owner could confirm for a person with no account); the CSV is
   not offered over MCP.
9. ~~**"I paid" on each stop**~~: done (`lib/paid.ts`): an outlined "I paid" button on the stop's price line on Plan
   (under the stop on Today), named for its stop on hover and for screen readers, opens the Money tab's form filled in;
   a stop paid for shows "✓ paid 24 USD" linking to the expense. `/dev` "A stop already paid". A meal paid for is
   saved as food. Open: a meal held at a sight shares its place id, so paying one marks both as paid.
   **The budget is now the whole trip**: flights, the stay, food, sights, getting around and shopping. The form and MCP
   `start_trip` ask what the stay costs a night (null: the planner estimates a typical night, `local_costs.lodging_night`)
   and, when flying, what the flights cost (null: counted once recorded). Categories `food` and `flights` need
   migration 0007.
10. ~~**Leave-now reminders**~~: done (see "Leave-now reminders" above): clock-based, no location. True push reminders
    and location-aware reminders are written up in `FUTURE_PLANS.md`.
11. **Bulk expenses by chat** ("taxi 24 split with Sam, museum 40 for all" becomes several expenses) and **exchange
    rates** for expenses in another currency.
12. **Add and move on the website**: MCP has `add_stop` and `move_to_day`, the Plan page only removes. Both would also
    feed the traveler profile (`by: "traveler"`), which on the website now learns choices only from running late.

**Known rough edges**

- The head's Next step behaves oddly on a trip whose plan is still empty.
- Re-plan from now takes about a minute (every leg of every day is re-checked) and can nudge later days a little.
- Removing a stop already made today does nothing (it lives in the day's `done`, not the shortlist).
- Removing a sight (the website's remove button, MCP `remove_stop`) now fills free time the shortlist has no spares
  for with nearby sights from the free map search (`lib/sightFill.ts`, `buildTrip`'s `fillSights`), as extras, with
  "entry price not known" (they count 0 in the budget). Tested with mocks only, never against the real map search or
  in the browser. The other free edits (move, day settings, budget, hotel, running late) do not fill.
- Before-trip ticks do not follow the traveler to another device (would need a table).
- The traveler profile sorts words into kinds of thing with a fixed keyword list (`TOPICS` in `lib/profile.ts`): a
  word it does not know ("jazz", "onsen") shows nowhere on the page, though the planner still reads the words. Lines
  cannot be edited or forgotten one by one yet (deleting a trip forgets what it taught).
- The dev drawer starts folded, and the Play the trip player only shows while it is open: open the drawer after
  pressing Play.
- A sight with no opening hours in the map data (e.g. the Fogg Museum) can be scheduled outside its real hours.
- Smaller: hide "Continue with Google" while Google is off; undo from History (before/after is already stored); an
  editor role for members who should change the plan.

**Not planned**

- Accessibility (step-free routes, family limits): scrapped by the owner in December 2026.
- Restaurant ratings: parked until the app is stable (would need a paid places API).
