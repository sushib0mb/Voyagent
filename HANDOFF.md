# Handoff: money, sharing and accounts (December 2026)

For the next developer picking up Voyagent. It covers the work merged into `main` on 2026-12-01: what exists now,
how to set up and test it, what was never tested, and what to build next. `CLAUDE.md` has the project's architecture
and rules; `BRANCH_NOTES.md` has the per-branch detail (newest first); `DEPLOY.md` is the deployment guide.

## What the app does now

Voyagent plans a trip (a Claude agent picks places, a deterministic scheduler arranges days, a checker validates
against real transit, hours and budget). On top of that, this round added the part of the trip after planning:

| Area | What it does | Main files |
|---|---|---|
| Live updates | An open trip page reloads when the trip is saved elsewhere (e.g. by the user's agent over MCP): Supabase Realtime push plus a light version check (on focus, every 15 s while the push is down, every 2 min while up). | `lib/liveTrip.ts`, `lib/supabase/browser.ts` (`watchTrip`), `GET /api/trips/[id]?only=version` |
| Plan page layout | Fills the screen: the days scroll, the map stays put and takes 42% on every device (right when wide, top on phones). Tabs (Plan, Expenses, People, History) sit in their own row and never move. | `components/TripView.tsx` (`useFitToScreen`), `app/trips/[id]/layout.tsx`, `components/TripTabs.tsx` |
| Budget | Covers sights, tickets, local transport, a rented car, shopping and other; **not meals, lodging or flights** (meal prices are only the planner's guesses). Changeable in place on the Plan header and the Expenses page, without re-planning. | `lib/checker.ts`, `lib/scheduler.ts`, `lib/money.ts` (`plannedTotal`, `withBudget`), `components/BudgetEditor.tsx` |
| Expenses | Per trip, by day (each day opens to its expenses: add, edit, delete), with receipt photos (shrunk in the browser, private storage, 1-hour signed links), categories, a donut by category, spending vs. plan and a projection. | `components/Expenses.tsx`, `components/CategoryPie.tsx`, `lib/money.ts`, `app/api/trips/[id]/expenses/**` |
| Budget re-plan | When heading over budget, lists the paid sights still ahead (optional ones ticked, must-sees for the traveler to decide) and rebuilds the rest of the trip without them (real transit, no AI, free). | `lib/money.ts` (`fitBudget`, `leaveOut`), `/api/revise` |
| Recap | After the last day: spent vs. budget and plan, per day, costliest day, biggest expenses. | `lib/money.ts` (`recap`) |
| Sharing | The owner makes invite links on the People tab (`/join#inv_...`, 14 days, revocable, only a hash stored). An account that opens one becomes a **member**: sees the plan, adds, edits and deletes expenses; only the owner changes the plan, budget and sharing. Guests must create an account first; the invite page shows only the trip and the sign-in form, and joins automatically after sign-in. | `components/People.tsx`, `components/JoinTrip.tsx`, `lib/invites.ts`, `lib/store.ts` (`access`, `membership`), `app/api/join`, `app/api/trips/[id]/{invites,members,people}` |
| Splits and settle-up | Each trip has a list of people (with or without an account). An expense has "Paid by" (defaults to whoever adds it) and "Shared by". The settle-up shows each person's paid, share and balance, and the fewest payments that clear everyone (exact up to 15 people: most zero-sum groups by DP over subsets; greedy beyond). | `lib/settle.ts`, `tests/settle.test.ts` |
| History | Every expense added, changed (only what changed) or deleted, receipts, people and members, with who and when. Never blocks a change if writing it fails. | `trip_activity` table, `lib/store.ts` (`record`, `listActivity`), `components/History.tsx` |
| Accounts | Name at sign-up and on the profile; change email (confirmation link) and password; sign-out only in the site menu. A "Check your email" panel after sign-up when confirmation is on. | `components/AccountPanel.tsx`, `lib/account.ts` |
| No silent account switches | The Supabase client no longer adopts a sign-in from the address. If a link (Google, confirmation, reset, email change) belongs to someone other than the signed-in account, the app asks "Switch accounts?" first; pages wait for the answer. | `components/SessionSwitch.tsx`, `lib/supabase/browser.ts` (`linkSession`, `linkDecided`) |
| Motion | Panels unfold and fold (`Unfold`, `useLeaving`), buttons ease and give on press, pages fade in, the landing reveals on scroll. All off with reduced motion. | `components/Unfold.tsx`, `components/Reveal.tsx`, end of `app/globals.css` |

## Setting up

1. `npm install`, copy `.env.local.example` to `.env.local` and fill in the Supabase URL, publishable key and secret
   key (and an Anthropic key only if the server should pay for plans). Never commit it or print it.
2. **Run every file in `supabase/migrations`, in order, in the Supabase SQL Editor** (`0001` to `0006`; each is safe
   to run again). The project's database has `0001` to `0005`; **`0006_payments.sql` (settle-up payments) still
   needs to be run**.
3. Supabase dashboard:
   - Authentication, URL Configuration, Redirect URLs: `http://localhost:3000/account` and `http://localhost:3000/join`
     (plus the deployed site's, see `DEPLOY.md`).
   - Email confirmation may be on or off; both flows work.
   - Google: off in the project today. Turning it on is in `DEPLOY.md` step 6 and `BRANCH_NOTES.md` (password and
     Google sign-in).
4. `npm run dev`, then `/dev` loads sample trips without calling Claude.

## Testing

- `npm test` (143 tests, no network), `npx next typegen` then `npx tsc --noEmit`, `npx eslint .`, `npx next build`. All
  pass on `main` as merged.
- **Never run real Claude plans without the project owner's OK**: they cost money. The money, sharing and history
  features need no Claude at all.
- Sharing needs two real accounts. Use a normal window for the owner and a private window for the second account.

### Checked in a browser

Live updates (version bumped server-side, page reloads in about a second); the plan layout on desktop and phone;
expenses, receipts' error path, budget re-plan (about two minutes of real transit lookups), pie; the invite page as a
fresh guest (only the logo and the form), the People tab, a split and its settle-up ("Trip owner pays Sam 40.00
USD"); History after migration 0005 (add, change, delete).

### Never tested end to end (do these first)

- A second account joining through a link, then adding and deleting expenses as a member, and seeing them in History.
- The "Switch accounts?" prompt (open a confirmation link in a browser signed in to another account).
- A real sign-up with email confirmation, a name change, an email change, Google sign-in (Google is off).
- A stored receipt photo and its signed link, the recap with a real past trip, a phone camera (HEIC) photo.
- A real deployment (`DEPLOY.md`), and an edit from Claude Desktop over MCP showing up live.
- A "stuck at Joining..." report was fixed defensively (full-page open, 20 s timeout, the sign-in gate always
  released) but never reproduced; if it comes back, check the server log for `/api/join`.

## Where the rules live

- Only `lib/store.ts` talks to the database, with the secret key. Every query filters by the user: their own rows,
  or a trip they are a member of, checked by `access()` / `membership()` before anything is read. Changes to the plan
  and sharing are owner-only; expenses are owner-or-member. Expense rows always belong to the trip's owner
  (`user_id`), so they move with the trip; who did what is in the history.
- Row level security mirrors this (`is_trip_member`), which is what Realtime uses.
- Invite tokens and agent tokens are stored only as SHA-256 hashes. The invite token travels in the URL fragment
  and request bodies, never a query string.

## What to build next

From the UX brainstorm with the project owner (the gap between planning, the trip itself, and settling up):

1. **A trip page that follows the phase**: before (plan, prep list, invite companions), during (a "Today" card: next
   stop, leave-by time, today's spend, one-tap add), after (recap and settle-up first).
2. **"I paid" on each stop** in the itinerary, opening the expense form prefilled (day, place, planned price,
   everyone sharing, the payer). Turns planned costs into confirmed expenses.
3. **Close the trip**: mark settle-up payments as done (and confirmed by the payee), a "settled" state, share or
   export the final split (CSV).
4. **Bulk entry by chat**: "taxi 24 split with Sam, museum 40 for all" becomes several expenses.
5. Smaller: hide "Continue with Google" when the project has Google off; undo from History (the before/after is
   already stored in `trip_activity.details`); exchange rates for expenses in another currency; editor role for
   members who should change the plan.
6. Separately planned: wave 3 accessibility (step-free routes, family limits; changes the scheduler) and wave 4 live
   trip (re-plan from "now", leave-now reminders).
