# Class demo

Demo mode is a switch at **/demo**, which nothing on the site links to. Start demo resets the demo traveler's trips,
signs the browser in as them and turns on the developer tools and the recorded Tokyo plan, in that browser only. The
whole trip can be shown in a few minutes without waiting on Claude. It works the same with `npm run dev`, with
`npm run build` and `npm start`, and on the deployed site.

## Set up once

1. In `.env.local`, set an email, password and name for the demo traveler (`DEMO_EMAIL`, `DEMO_PASSWORD`,
   `DEMO_NAME`) and for a friend (`DEMO_FRIEND_...`), as in `.env.local.example`. The emails can be made up, since
   nothing is sent to them. To use the demo on the deployed site, add the same settings in Vercel.
2. For the class, run the site with `npm run build`, then `npm start`. Pages open at once; `npm run dev` pauses on
   each page the first time.
3. Rehearse once. The hotel search and the days rebuilt around each of its three hotels are recorded
   (`lib/demoHotels.json`), so in demo mode the card fills at once and **Stay here** takes about a second, on any
   machine, with nothing cached.

## The walk-through

1. Open **/demo** in a private window and press **Start demo**. It takes a few seconds, then the landing page opens,
   signed in as the demo traveler. My trips now has:
   - **Past:** Bangkok, about three weeks ago, settled with your friend
   - **Now:** Boston, on its second day today, with spending shared with Sam
   - **Ahead:** Las Vegas and San Francisco, in about five weeks
   - **Shared with you:** your friend's Paris trip, in about three weeks
2. **New trip.** Type Tokyo. Open the dates, go to January 2027 and click **20**, then **23** (3 nights); leave
   the times as "any time". Under where you're staying, choose **suggest hotels**, and type a budget such as 1500.
   Interests can be anything: the demo trip is saved with the recorded request. Press Plan trip: the planning log
   plays back in about 20 seconds, then the trip opens.
3. **Plan tab.** "Choose your base" shows three hotels with their average ride to the sights, and under them the
   planner's own pick, the **H** on the map, which can be kept too. Pick the first, **Hotel Villa Fontaine
   Otemachi**: the days are rebuilt around it with real transit (recorded, so it takes a second), and step 4's change
   is recorded on top of it.
4. **Change plan.** Day 3 is six museums and towers back to back. Press **Change plan** on the trip's head line,
   type "Day 3 has too many museums. Swap a couple of them for a park or a garden." and press Replan. The agent's
   log plays back in about 12 seconds and Day 3 changes. Whatever is typed, Replan plays this same recorded change,
   but type that sentence so what the audience sees matches.
5. **Prepare tab.** The checklist, book-ahead dates, entry rules and packing.
6. **On the trip.** Open the yellow **Dev** tab on the right, pick **Day 2** as today and set a time such as 11:30.
   The tab becomes **Today**. Press **Play the trip** (the Dev drawer folds away, the player stays; its × ends it),
   then Play the day, to run the day on a fast clock. **What goes wrong** picks the scenario: the train is late (the
   day re-plans itself as it happens), or **you leave late** (the clock stops at "You are 20 min late"; press the
   banner's Re-plan the rest of today). Both re-plans are worked out as the day starts, so they show at once.
7. **Wrap up.** In the Dev tab, pick **The day after the trip**, then press **Add sample spending**: a stay, tickets,
   meals and rides paid by you and Sam. It opens Money.
8. **Money** shows spending against the plan and who owes whom. **People** shows Sam, invite links and the history.

Press Start demo again (on /demo) to reset everything between rehearsals. **Exit demo** signs out and turns the
tools off. Typing a different trip than step 2's, or pressing Replan with another hotel picked than step 3's, plans
for real with Claude, and costs money.

## Behind the switch

- `lib/devClock.ts`: demo mode is a `voyagent-demo` cookie in the browser. The dev tools show in development or with
  the cookie; the server honours the pretend date and plays the Tokyo recording only for requests that carry it.
- `lib/demoSeed.ts`: the reset. The trips are kept already checked in `lib/demoTrips.json`, so a reset only writes
  rows. `npm run demo:seed` runs the same reset from the command line.
- `lib/demo.ts` and `lib/demoReplay.ts`: the Tokyo recordings and their replay. The change (`DEMO_CHANGE`) plays
  back for the demo trip at `DEMO_CHANGE_HOTEL`, whatever was typed (`matchesDemoChange`).
- `npm run demo:change` makes the change once with Claude (about $0.25) on top of that hotel's recorded rebuild and
  saves it to `lib/demoChange.json`. Run it again after `npx tsx demo/hotels.ts`.
- `npm run demo:record` plans the Tokyo trip once with Claude (about $0.25) and saves it to `lib/demoTokyo.json`. Do
  this only if the trip or the planner changes, then run `npx tsx demo/hotels.ts` (free, a few minutes): it records
  the hotel search and the rebuild for each hotel to `lib/demoHotels.json`, which `lib/demoHotels.ts` serves only for
  the recorded trip (`demoKey` in `lib/demo.ts`); any other trip, or the demo trip after an edit, is done for real. `npx tsx demo/paris.ts`, then `npx tsx demo/fixtures.ts`, rebuild the
  saved trips (free).
